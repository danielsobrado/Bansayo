package app.bansayo.android

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.hardware.display.DisplayManager
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.util.Log
import android.util.Size
import android.view.Surface
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.Lifecycle
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import app.bansayo.android.solo.*
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors

class SoloTrainingActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val stage by lazy { SkeletonView(this) }
    private val left by lazy { title("0", 48f) }
    private val right by lazy { title("0", 48f) }
    private val total by lazy { title("Total 0", 32f) }
    private val jabCount by lazy { title("0", 48f) }
    private val crossCount by lazy { title("0", 48f) }
    private val kneeLeft by lazy { title("0", 48f) }
    private val kneeRight by lazy { title("0", 48f) }
    private val jabLabel by lazy { eyebrow("Jab") }
    private val crossLabel by lazy { eyebrow("Cross") }
    private val status by lazy { label("Waiting for camera") }
    private val audio by lazy { label("Checking offline voice") }
    private val diagnostic by lazy { label("Optional local landmark recording · no video") }
    private val record by lazy { CheckBox(this).apply { text = "Save diagnostic recording"; setTextColor(Palette.TEXT); isChecked = false } }
    private val usbTrace by lazy { CheckBox(this).apply {
        text = "Live USB recognition trace"; setTextColor(Palette.TEXT)
        visibility = if (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) android.view.View.VISIBLE else android.view.View.GONE
    } }
    private val liveDetails by lazy { label("Start counting to inspect recognition").apply {
        visibility = android.view.View.GONE
    } }
    private val inspect by lazy { CheckBox(this).apply {
        text = "Show recognition details"; setTextColor(Palette.TEXT)
        setOnCheckedChangeListener { _, enabled ->
            liveDetails.visibility = if (enabled) android.view.View.VISIBLE else android.view.View.GONE
        }
    } }
    private val cameraButton by lazy { button("Switch camera") { switchCamera() }.apply { isEnabled = false } }
    private val action by lazy { primaryButton("Start counting") { toggle() }.apply { isEnabled = false } }
    private lateinit var config: KickConfig
    private lateinit var counter: FrontKickCounter
    private lateinit var punches: PunchCounter
    private var stance = Stance.ORTHODOX
    private var punchCounts = PunchCounts()
    private var selector: PoseObservationSelector = SingleSourceSelector(FRONT_SOURCE)
    private var front = true
    private var source: LocalPoseSource? = null
    private var analysis: ImageAnalysis? = null
    private var provider: ProcessCameraProvider? = null
    private var poseModel: PoseModel? = null
    private var tts: TextToSpeech? = null
    private var voiceReady = false
    private var active = false
    private var recordingId = ""
    private var historyCapture: SoloHistoryCapture? = null
    private var poseSequence = 0L
    private var usbOversize = 0L
    private val usbStatus by lazy { label("USB trace off") }
    @Volatile private var sessionEpoch = 0L
    private var closingJournal: SessionJournal? = null
    private var voiceStartPending = false
    private var workoutProgram: WorkoutProgram? = null
    private var workoutRun: WorkoutRun? = null
    private var importingWorkout = false
    private val workoutName by lazy { label() }
    private val workoutPrompt by lazy { title("", 26f).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE } }
    private val workoutProgress by lazy { label() }
    private val catalog by lazy { ExerciseCatalog.load(assets) }
    private val workoutNext by lazy { button("Next") { workoutRun?.let { if (it.next()) advanceWorkout() } } }
    private val workoutTick = object : Runnable {
        override fun run() {
            val run = workoutRun ?: return
            if (!active) return
            if (run.remaining(SystemClock.elapsedRealtime()) == 0 && run.next()) advanceWorkout() else showWorkout()
            handler.postDelayed(this, 250)
        }
    }
    private val useWorkout by lazy { CheckBox(this).apply {
        text = "Use imported workout"
        setTextColor(Palette.TEXT)
        setOnCheckedChangeListener { _, checked ->
            workoutRun = null
            prefs.edit().putBoolean(USE_WORKOUT, checked).apply()
            showWorkout()
        }
    } }
    private val importWorkout by lazy { button("Import workout") {
        workoutPicker.launch(arrayOf("application/json", "application/octet-stream", "text/plain"))
    } }
    private val workoutPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && !active && !importingWorkout) {
            importingWorkout = true
            showWorkout()
            worker.execute {
                val result = runCatching {
                    val input = requireNotNull(contentResolver.openInputStream(uri)) { "The file could not be opened." }
                    val text = input.use { WorkoutProgram.readFile(it) }
                    val program = WorkoutProgram.parse(text, catalog)
                    check(prefs.edit().putString(WORKOUT_JSON, text).putBoolean(USE_WORKOUT, true).commit()) {
                        "The workout could not be saved."
                    }
                    program
                }
                runOnUiThread {
                    if (isDestroyed) return@runOnUiThread
                    importingWorkout = false
                    result.onSuccess {
                        workoutProgram = it
                        workoutRun = null
                        useWorkout.isChecked = true
                    }
                    showWorkout()
                    result.onFailure {
                        workoutProgress.text = if (it is org.json.JSONException) "Import failed: invalid workout JSON."
                        else "Import failed: ${it.localizedMessage ?: "the workout could not be read."}"
                    }
                }
            }
        }
    }
    private var exportFile: File? = null
    private val exportButton by lazy { button("Export last recording") { chooseExport() }.apply { isEnabled = false } }
    private val exportDestination = registerForActivityResult(ActivityResultContracts.CreateDocument("application/x-ndjson")) { uri ->
        val file = exportFile
        if (uri != null && file != null) {
            exportButton.isEnabled = false
            worker.execute {
                val result = runCatching {
                    requireNotNull(contentResolver.openOutputStream(uri, "w")).use { output ->
                        file.inputStream().use { it.copyTo(output) }
                    }
                }
                runOnUiThread {
                    if (!isDestroyed) {
                        diagnostic.text = if (result.isSuccess) "Recording exported" else "Export failed: ${result.exceptionOrNull()?.message}"
                        exportButton.isEnabled = !active
                    }
                }
            }
        }
    }

    private fun chooseExport() {
        if (active || closingJournal != null) return
        val file = exportFile ?: return
        exportDestination.launch("bansayo-${file.name}")
    }
    private var journal: SessionJournal? = null
    private val imuEnabled by lazy { CheckBox(this).apply { text = "Include Wi-Fi IMUs"; setTextColor(Palette.TEXT) } }
    private val imuStatus by lazy { label("IMU input disabled") }
    private val truth by lazy { label("Manual reference: L 0 / R 0") }
    private val truthButtons by lazy { listOf(
        button("L +1") { markTruth(true, 1) }, button("R +1") { markTruth(false, 1) },
        button("L −1") { markTruth(true, -1) }, button("R −1") { markTruth(false, -1) },
    ).onEach { it.isEnabled = false } }
    private var truthLeft = 0
    private var truthRight = 0
    private var latestCounts = KickCounts()
    private var lastAttempt: String? = null
    private val handler = Handler(Looper.getMainLooper())
    private var imuInput: TrainingImuInput? = null
    private var imuError: String? = null
    private val imuTick = object : Runnable {
        override fun run() {
            val input = imuInput ?: return
            imuStatus.text = imuError ?: input.describe()
            handler.postDelayed(this, 500)
        }
    }
    private var lastFrameMs: Long? = null
    private val body by lazy { LinearLayout(this) }
    private lateinit var panel: View

    /** Camera beside the controls in landscape, above them in portrait. */
    private fun arrange(orientation: Int) {
        val landscape = orientation == Configuration.ORIENTATION_LANDSCAPE
        body.removeAllViews()
        body.orientation = if (landscape) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        body.addView(stage, if (landscape) LinearLayout.LayoutParams(0, -1, 3f) else LinearLayout.LayoutParams(-1, 0, 1.1f))
        body.addView(panel, if (landscape) LinearLayout.LayoutParams(0, -1, 2f) else LinearLayout.LayoutParams(-1, 0, 1f))
    }

    // A 180° flip keeps the same configuration, so only the display listener sees it.
    private val displays by lazy { getSystemService(DisplayManager::class.java) }
    private val flip = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = Unit
        override fun onDisplayRemoved(displayId: Int) = Unit
        override fun onDisplayChanged(displayId: Int) {
            val display = stage.display ?: return
            if (display.displayId == displayId) analysis?.targetRotation = display.rotation
        }
    }

    override fun onStart() {
        super.onStart()
        displays.registerDisplayListener(flip, handler)
        // Settings may have changed the pose model while this screen was stopped.
        provider?.let { if (poseModel != null && PoseModel.load(this) != poseModel) attachCamera(it) }
        stance = Stance.load(this)
        showPunches(punchCounts)
        handler.post(::resumeVoice) // the lifecycle reports STARTED only after onStart returns
    }

    // Rotation is handled here instead of recreating the activity, so the camera, counts and recording keep running.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        arrange(newConfig.orientation)
        stage.display?.rotation?.let { analysis?.targetRotation = it }
        // A kick half-way through the turn would mix two frame orientations: drop it, keep the counts.
        if (active && ::counter.isInitialized) { counter.interrupt(); punches.interrupt() }
    }

    private val prefs by lazy { getSharedPreferences("solo", MODE_PRIVATE) }
    private val voiceStatus by lazy { label("Voice start off") }
    private val voice: VoiceCommand by lazy {
        VoiceCommand(this, onCommand = { command ->
            when (command) {
                Voice.START -> startByVoice()
                // Hands-free Next: finishes a hand-counted or timed item, or skips a missed strike.
                Voice.NEXT -> if (active) workoutRun?.let { if (it.next()) advanceWorkout() }
                Voice.STOP -> {
                    val wasActive = active
                    if (wasActive || voiceStartPending) stopSession()
                    if (wasActive && voiceReady) {
                        val message = if (workoutRun != null) "Workout stopped" else "Stopped. ${latestCounts.total} kicks"
                        tts?.speak(message, TextToSpeech.QUEUE_FLUSH, null, "voice-stop")
                    }
                }
            }
        }, onState = { voiceStatus.text = it })
    }
    private val voiceToggle: CheckBox by lazy {
        CheckBox(this).apply {
            text = "Voice: say “start”, “next” or “stop”"
            setTextColor(Palette.TEXT)
            isChecked = prefs.getBoolean("voice_start", false)
            setOnCheckedChangeListener { _, on ->
                prefs.edit().putBoolean("voice_start", on).apply()
                if (!on) { voice.stop(); voiceStatus.text = "Voice start off" }
                else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) resumeVoice()
                else microphone.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
    }
    private val microphone = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) resumeVoice() else { voiceToggle.isChecked = false; voiceStatus.text = "Microphone permission denied · use the button" }
    }

    /** Listens while visible and opted in, idle or counting. */
    private fun resumeVoice() {
        if (voiceToggle.isChecked && !isFinishing &&
            lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) &&
            checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) voice.start()
    }

    private val permission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) bindCamera() else status.text = "Camera permission denied. Reopen to try again."
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // A screen timeout stops the activity and with it the session; the athlete is away from the phone.
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        workoutProgram = prefs.getString(WORKOUT_JSON, null)?.let { runCatching { WorkoutProgram.parse(it, catalog) }.getOrNull() }
        useWorkout.isChecked = workoutProgram != null && prefs.getBoolean(USE_WORKOUT, true)
        showWorkout()
        val controls = column(
            eyebrow("Offline · teeps, knees and straight punches"),
            card(eyebrow("Workout"), workoutName, workoutPrompt, workoutProgress, row(action, importWorkout, workoutNext), useWorkout),
            total,
            row(card(eyebrow("Left teep"), left), card(eyebrow("Right teep"), right)),
            row(card(eyebrow("Left knee"), kneeLeft), card(eyebrow("Right knee"), kneeRight)),
            row(card(jabLabel, jabCount), card(crossLabel, crossCount)),
            voiceToggle, voiceStatus, status, cameraButton, inspect, liveDetails,
            audio, diagnostic, record, usbTrace, usbStatus, imuEnabled, imuStatus, exportButton,
            heading("Manual reference"), truth,
            row(truthButtons[0], truthButtons[1]), row(truthButtons[2], truthButtons[3]),
            label("Camera counts attempts. IMUs are recorded for comparison, not used to count yet."),
            button("Reset counts") {
                if (::counter.isInitialized) {
                    workoutRun = null
                    stopSession()
                    counter.reset()
                    punches.reset()
                    showCounts(KickCounts())
                    showPunches(PunchCounts())
                }
            },
            label("Show the whole body from a diagonal side angle. Use a stable stand."),
            padding = 12,
        )
        panel = scroll(controls)
        screen(body, title = "Solo training", settingsAction = false)
        arrange(resources.configuration.orientation)
        try {
            config = assets.open("solo-training.yaml").use { KickConfig.load(it) }
            counter = FrontKickCounter(config)
            punches = PunchCounter(assets.open("solo-training.yaml").use { PunchConfig.load(it) })
        } catch (error: Exception) {
            Log.e(TAG, "Invalid solo training configuration", error)
            status.text = "Training configuration could not be loaded."
            return
        }
        tts = TextToSpeech(this) { result ->
            if (isDestroyed) return@TextToSpeech
            val engine = tts
            val voice = if (result == TextToSpeech.SUCCESS) engine?.voices?.firstOrNull {
                !it.isNetworkConnectionRequired && it.locale.language == Locale.ENGLISH.language
            } else null
            voiceReady = voice != null && engine?.setVoice(voice) == TextToSpeech.SUCCESS
            engine?.setSpeechRate(1.8f) // call-outs must finish before the next rep
            audio.text = if (voiceReady) "Offline voice ready" else "Offline English voice unavailable; visual count only"
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) bindCamera()
        else permission.launch(Manifest.permission.CAMERA)
    }

    private fun bindCamera() {
        val future = ProcessCameraProvider.getInstance(this)
        future.addListener({
            if (isDestroyed || isFinishing) return@addListener
            try {
                val cameraProvider = future.get()
                provider = cameraProvider
                if (!cameraProvider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) front = false
                attachCamera(cameraProvider)
            } catch (error: Exception) {
                onError(error)
                action.isEnabled = false
            }
        }, ContextCompat.getMainExecutor(this))
    }

    private fun switchCamera() {
        val cameraProvider = provider ?: return
        if (active) return
        front = !front
        try {
            attachCamera(cameraProvider)
        } catch (error: Exception) {
            action.isEnabled = false
            onError(error)
        }
    }

    private fun attachCamera(cameraProvider: ProcessCameraProvider) {
        action.isEnabled = false
        analysis?.clearAnalyzer()
        analysis?.let { cameraProvider.unbind(it) }
        source?.close()
        source = null
        analysis = null
        lastFrameMs = null
        stage.image = null
        stage.setLandmarks(emptyList(), 640 to 480, "coco17.body")
        val sourceId = if (front) FRONT_SOURCE else REAR_SOURCE
        selector = SingleSourceSelector(sourceId)
        val model = PoseModel.load(this)
        poseModel = model
        val local = LocalPoseSource(sourceId, model, ContextCompat.getMainExecutor(this), { sessionEpoch }, ::onPose, ::onError)
        source = local
        val useCase = ImageAnalysis.Builder()
            .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(
                ResolutionStrategy(Size(640, 480), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
            ).build())
            .setTargetRotation(stage.display?.rotation ?: Surface.ROTATION_0)
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
        analysis = useCase
        useCase.setAnalyzer(worker, local)
        cameraProvider.bindToLifecycle(this, if (front) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA, useCase)
        cameraButton.isEnabled = cameraProvider.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) && cameraProvider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)
        cameraButton.text = if (front) "Use rear camera" else "Use front camera"
        action.isEnabled = true
    }

    private fun onPose(raw: PoseObservation, bitmap: Bitmap, epoch: Long) {
        if (isFinishing || isDestroyed || !lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) { bitmap.recycle(); return }
        val frame = selector.select(raw) ?: run { bitmap.recycle(); return }
        stage.image = bitmap
        // Do not recycle an image still referenced by the hardware rendering pipeline.
        stage.setLandmarks(Body.coco17.map { i ->
            frame.landmarks.getOrNull(i)?.takeIf { it.reliable(config.minConfidence) }
                ?.let { floatArrayOf(it.x, it.y) }
        }, frame.width to frame.height, "coco17.body")
        val delta = lastFrameMs?.let { frame.timestampMs - it }
        lastFrameMs = frame.timestampMs
        val fps = if (delta != null && delta > 0) 1000 / delta else 0
        val confidence = Body.kickLandmarks.minOf { i ->
            frame.landmarks.getOrNull(i)?.takeIf { it.reliable(0.0) }?.confidence ?: 0f
        }
        val quality = "${(confidence * 100).toInt()}% min confidence · ${fps} fps · ${poseModel?.label?.substringBefore(" (") ?: ""}"
        if (!active) {
            val hint = KickTraceReadout.framingHint(Body.kickLandmarks.filter { i ->
                frame.landmarks.getOrNull(i)?.reliable(config.minConfidence) != true
            })
            status.text = "${hint ?: "Ready"} · $quality"
            return
        }
        if (epoch != sessionEpoch) return
        val update = counter.accept(frame)
        showCounts(update.counts)
        val punch = punches.accept(frame)
        showPunches(punch.counts)
        if (inspect.isChecked) liveDetails.text = KickTraceReadout.describe(update, config)
        val sequence = poseSequence++
        if (usbTrace.isChecked && usbTrace.visibility == android.view.View.VISIBLE) {
            val encoded = PoseTraceJson.encode(frame, update, recordingId, sequence, punch)
            if (encoded.toByteArray(Charsets.UTF_8).size <= USB_LOG_MAX_BYTES) {
                Log.d(USB_TRACE_TAG, encoded)
                if (usbOversize == 0L) usbStatus.text = "USB trace active"
            } else {
                usbOversize++
                usbStatus.text = "USB omitted $usbOversize oversized poses · use local recording"
                if (usbOversize == 1L) Log.w(TAG, "USB pose trace exceeds safe log payload")
            }
        }
        update.attempt?.let {
            lastAttempt = KickTraceReadout.attempt(it)
            historyCapture?.add(it, SystemClock.elapsedRealtime())
        }
        status.text = (if (update.tracking) "L: ${update.leftPhase} · R: ${update.rightPhase} · $quality"
            else "${KickTraceReadout.framingHint(update.trace?.unreliable.orEmpty()) ?: "Tracking incomplete"} · $quality") +
            (lastAttempt?.let { " · Last: $it" } ?: "")
        journal?.let {
            it.append(frame, update, recordingId, sequence, punch)
            if (it.failed || it.dropped > 0 || it.limitReached) diagnostic.text = when {
                it.failed -> "Recording failed"
                it.limitReached -> "Recording size limit reached · counting continues"
                else -> "Recording issue · ${it.dropped} dropped frames"
            }
        }
        val run = workoutRun
        if (run != null) {
            if (run.accept(stance, punch.completed, update.completed)) advanceWorkout()
        } else if (update.completed != null && voiceReady) {
            // Short call-out, no count: kicks can follow each other fast and QUEUE_FLUSH cuts the previous one.
            tts?.speak("${update.completed.name.lowercase()} teep", TextToSpeech.QUEUE_FLUSH, null, "rep-${update.counts.total}")
        } else if (update.knee != null && voiceReady) {
            tts?.speak("${update.knee.name.lowercase()} knee", TextToSpeech.QUEUE_FLUSH, null, "knee-${update.counts}")
        } else if (punch.completed.isNotEmpty() && voiceReady) {
            // Punches come in fast combinations: name the last one only.
            tts?.speak(stance.punchName(punch.completed.last()), TextToSpeech.QUEUE_FLUSH, null, "punch-${punch.counts}")
        }
    }

    /** Counts are per hand; the stance setting decides which hand is the jab. */
    private fun showPunches(counts: PunchCounts) {
        punchCounts = counts
        val jabLeft = stance.jab == Hand.LEFT
        jabLabel.text = if (jabLeft) "Jab · left hand" else "Jab · right hand"
        crossLabel.text = if (jabLeft) "Cross · right hand" else "Cross · left hand"
        jabCount.text = (if (jabLeft) counts.left else counts.right).toString()
        crossCount.text = (if (jabLeft) counts.right else counts.left).toString()
    }

    private fun onError(error: Exception) {
        Log.e(TAG, "Local pose or camera failure", error)
        if (::counter.isInitialized) { counter.interrupt(); punches.interrupt() }
        status.text = "Camera or pose error. Check camera access and lighting."
        liveDetails.text = "Recognition interrupted"
        lastFrameMs = null
    }

    private fun showCounts(counts: KickCounts) {
        latestCounts = counts
        updateTruth()
        left.text = counts.left.toString()
        right.text = counts.right.toString()
        kneeLeft.text = counts.kneeLeft.toString()
        kneeRight.text = counts.kneeRight.toString()
        total.text = "Teeps ${counts.total}"
    }

    private fun markTruth(isLeft: Boolean, delta: Int) {
        if (!active) return
        if (isLeft) truthLeft = (truthLeft + delta).coerceAtLeast(0)
        else truthRight = (truthRight + delta).coerceAtLeast(0)
        updateTruth()
        historyCapture?.manualMarked = true
        journal?.appendTruth(truthLeft, truthRight, SystemClock.elapsedRealtimeNanos() / 1000)
    }

    private fun updateTruth() {
        truth.text = "Manual L $truthLeft / R $truthRight · camera minus manual: L ${latestCounts.left - truthLeft} / R ${latestCounts.right - truthRight}"
    }

    private fun toggle() {
        if (active || voiceStartPending) stopSession() else startSession()
    }

    private fun startByVoice() {
        if (!action.isEnabled || voiceStartPending || importingWorkout) return
        if (active) stopSession()
        if (closingJournal != null) {
            resetSessionCounts()
            voiceStartPending = true
            showWorkout()
            return
        }
        startSession()
        if (active && workoutRun == null && voiceReady) tts?.speak("Go", TextToSpeech.QUEUE_FLUSH, null, "voice-start")
    }

    private fun showWorkout() {
        val program = workoutProgram
        val enabled = program != null && useWorkout.isChecked
        val run = workoutRun
        importWorkout.isEnabled = !active && !importingWorkout && !voiceStartPending
        useWorkout.visibility = if (program != null) View.VISIBLE else View.GONE
        useWorkout.isEnabled = importWorkout.isEnabled
        workoutName.text = program?.name ?: "Import a workout JSON from the desktop builder."
        workoutPrompt.visibility = if (enabled && run != null) View.VISIBLE else View.GONE
        workoutPrompt.text = when {
            run?.expected == null -> "Workout complete"
            active -> run.expected?.label.orEmpty()
            else -> "Workout stopped"
        }
        workoutProgress.text = when {
            importingWorkout -> "Importing workout…"
            program == null || !enabled -> "Free counting"
            run != null -> "${run.completed} of ${run.program.steps.size} complete" + when (val item = run.expected) {
                is Timed -> " · ${run.remaining(SystemClock.elapsedRealtime())} s left"
                is Manual -> " · ${item.reps} reps, tap Next when done"
                else -> ""
            }
            else -> "${program.steps.size} items · First: ${program.steps.first().label}"
        }
        workoutNext.visibility = if (active && run?.expected != null) View.VISIBLE else View.GONE
        action.text = when {
            voiceStartPending -> "Cancel start"
            active && enabled -> "Stop workout"
            active -> "Stop counting"
            enabled -> "Start workout"
            else -> "Start counting"
        }
    }

    private fun advanceWorkout() {
        if (workoutRun?.expected == null) stopSession() else showWorkout()
        speakWorkoutCue()
    }

    private fun speakWorkoutCue() {
        val run = workoutRun ?: return
        if (voiceReady) tts?.speak(run.expected?.label ?: "Workout complete", TextToSpeech.QUEUE_FLUSH, null, "workout-${run.completed}")
    }

    private fun resetSessionCounts() {
        counter.reset()
        punches.reset()
        showPunches(PunchCounts())
        lastAttempt = null
        truthLeft = 0
        truthRight = 0
        showCounts(KickCounts())
    }

    private fun startSession() {
        if (importingWorkout) return
        if (closingJournal != null) {
            diagnostic.text = "Previous recording is still finalizing. Try Start again when it finishes."
            return
        }
        sessionEpoch++
        recordingId = UUID.randomUUID().toString()
        historyCapture = SoloHistoryCapture(recordingId, System.currentTimeMillis(), SystemClock.elapsedRealtime())
        poseSequence = 0L
        usbOversize = 0L
        usbStatus.text = if (usbTrace.isChecked) "USB trace waiting for poses" else "USB trace off"
        if (record.isChecked) exportFile = null
        exportButton.isEnabled = false
        resetSessionCounts()
        workoutRun = workoutProgram?.takeIf { useWorkout.isChecked }?.let(::WorkoutRun)
        active = true
        closingJournal = null
        record.isEnabled = false
        cameraButton.isEnabled = false
        journal = if (record.isChecked) SessionJournal(File(filesDir, "solo-sessions/$recordingId.jsonl")) else null
        diagnostic.text = if (journal != null) "Recording local observations · no video" else "Recording disabled"
        truthButtons.forEach { it.isEnabled = true }
        imuEnabled.isEnabled = false
        imuError = null
        if (imuEnabled.isChecked) {
            try {
                val epoch = sessionEpoch
                imuInput = TrainingImuInput(this, journal) { error ->
                    runOnUiThread { if (active && epoch == sessionEpoch) imuError = "IMU receiver failed: ${error.message}" }
                }
                handler.post(imuTick)
            } catch (error: Exception) {
                Log.e(TAG, "Cannot start IMU input", error)
                imuStatus.text = "IMU input unavailable: ${error.message} · camera continues"
            }
        } else imuStatus.text = "IMU input disabled"
        handler.post(workoutTick)
        showWorkout()
        speakWorkoutCue()
    }

    private fun stopSession() {
        voiceStartPending = false
        val wasActive = active
        active = false
        if (wasActive) {
            sessionEpoch++
            historyCapture?.let { capture ->
                runCatching {
                    SoloHistoryStore(this).save(capture.finish(SystemClock.elapsedRealtime(), latestCounts, truthLeft, truthRight, punchCounts))
                }.onFailure {
                    Log.e(TAG, "Cannot save solo session history", it)
                    android.widget.Toast.makeText(this, "Could not save session history", android.widget.Toast.LENGTH_LONG).show()
                }
            }
            historyCapture = null
        }
        liveDetails.text = "Start counting to inspect recognition"
        if (wasActive) usbStatus.text = "USB trace stopped · $usbOversize oversized poses omitted"
        handler.removeCallbacks(imuTick)
        handler.removeCallbacks(workoutTick)
        imuInput?.close()
        imuInput = null
        imuEnabled.isEnabled = true
        truthButtons.forEach { it.isEnabled = false }
        if (wasActive) imuStatus.text = "IMU input stopped"
        record.isEnabled = true
        if (wasActive) cameraButton.isEnabled = provider?.let {
            runCatching { it.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA) && it.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) }.getOrDefault(false)
        } ?: false
        if (::counter.isInitialized) { counter.interrupt(); punches.interrupt() }
        journal?.let { finished ->
            finished.appendTruth(truthLeft, truthRight, SystemClock.elapsedRealtimeNanos() / 1000)
            closingJournal = finished
            diagnostic.text = "Finalizing local recording…"
            finished.close {
                runOnUiThread {
                    if (closingJournal === finished) closingJournal = null
                    if (!isDestroyed && !active) {
                        if (finished.file.isFile && finished.file.length() > 0) exportFile = finished.file
                        exportButton.isEnabled = exportFile != null
                        diagnostic.text = when {
                            finished.failed -> "Recording failed or storage limit reached"
                            finished.limitReached -> "Local journal truncated at size limit · ${finished.file.name}"
                            else -> "Local journal: ${finished.file.name} · dropped ${finished.dropped}"
                        }
                        if (voiceStartPending) {
                            voiceStartPending = false
                            startByVoice()
                        }
                    }
                }
            }
        }
        journal = null
        if (closingJournal == null) exportButton.isEnabled = exportFile != null
        tts?.stop()
        showWorkout()
    }

    override fun onStop() {
        displays.unregisterDisplayListener(flip)
        stopSession()
        voice.stop()
        super.onStop()
    }

    override fun onDestroy() {
        voice.stop()
        analysis?.clearAnalyzer()
        analysis?.let { provider?.unbind(it) }
        source?.close()
        worker.shutdown()
        tts?.shutdown()
        stage.image = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "BansayoSolo"
        private const val USB_TRACE_TAG = "BansayoKick"
        private const val USB_LOG_MAX_BYTES = 3800
        private const val FRONT_SOURCE = "android.front"
        private const val REAR_SOURCE = "android.rear"
        private const val WORKOUT_JSON = "workout_json"
        private const val USE_WORKOUT = "use_workout"
    }
}
