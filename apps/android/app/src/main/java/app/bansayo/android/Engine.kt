package app.bansayo.android

import android.app.Activity
import android.content.Context
import android.net.Uri
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.IOException
import java.util.concurrent.TimeUnit

/** The remote engine is accessed only over certificate-validated HTTPS/WSS. */
data class Connection private constructor(val host: String, val port: Int, val token: String) {
    val base get() = HttpUrl.Builder().scheme("https").host(host).port(port).addPathSegments("api/v1/").build().toString()
    val wsBase get() = base.replaceFirst("https://", "wss://")

    override fun toString(): String = "Connection($host:$port)"

    companion object {
        private const val PREFS = "engine"

        fun validated(host: String, port: Int, token: String): Connection? {
            if (host.isBlank() || port !in 1..65535 || token.length !in 16..512 || token.any { it.code !in 33..126 }) return null
            val url = runCatching { HttpUrl.Builder().scheme("https").host(host.trim()).port(port).build() }.getOrNull() ?: return null
            return Connection(url.host, url.port, token)
        }

        fun load(ctx: Context): Connection? {
            val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            // Never migrate a plaintext LAN token into a remote request.
            if (p.contains("token")) p.edit().remove("token").apply()
            val host = p.getString("host", null) ?: return null
            val port = p.getInt("port", 443)
            val sealed = p.getString("sealed_token", null) ?: return null
            return runCatching {
                validated(host, port, EngineTokenStore.open(sealed, "$host:$port"))
            }.getOrNull()
        }

        fun save(ctx: Context, c: Connection) {
            val sealed = EngineTokenStore.seal(c.token, "${c.host}:${c.port}")
            check(ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("host", c.host).putInt("port", c.port).putString("sealed_token", sealed)
                .remove("token").commit()) { "Cannot save engine connection." }
        }

        fun fromPairingUri(uri: Uri): Connection? {
            if (uri.scheme != "bansayo" || uri.host != "pair" || uri.getQueryParameter("tls") != "1") return null
            val host = uri.getQueryParameter("host") ?: return null
            val portText = uri.getQueryParameter("port")
            val port = if (portText == null) 443 else portText.toIntOrNull() ?: return null
            return validated(host, port, uri.getQueryParameter("token") ?: return null)
        }
    }
}

/** HTTP and WebSocket access to the engine's API with the bearer token of LAN mode. */
object Engine {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .pingInterval(10, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val JSON = "application/json".toMediaType()
    const val UNREACHABLE = "Cannot reach the engine"
    const val REFUSED = "The engine refused the pairing token: pair again"

    /** Whether [error] is about the connection itself, so the fix is in Settings. */
    fun isConnectivity(error: String?) = error != null && (error.startsWith(UNREACHABLE) || error.startsWith(REFUSED))

    fun request(c: Connection, method: String, path: String, body: JSONObject? = null): Request {
        val b = Request.Builder().url(c.base + path).header("Authorization", "Bearer ${c.token}")
        return when (method) {
            "GET" -> b.get()
            else -> b.method(method, (body ?: JSONObject()).toString().toRequestBody(JSON))
        }.build()
    }

    /**
     * Calls the API and delivers `data` (a JSONObject, JSONArray or null) or an error message on
     * the activity's UI thread.
     */
    fun call(
        a: Activity,
        c: Connection,
        method: String,
        path: String,
        body: JSONObject? = null,
        done: (data: Any?, error: String?) -> Unit,
    ) {
        fun deliver(data: Any?, error: String?) {
            a.runOnUiThread {
                if (!a.isDestroyed && !a.isFinishing) done(if (data == JSONObject.NULL) null else data, error)
            }
        }
        val request = runCatching { request(c, method, path, body) }.getOrElse {
            deliver(null, "Invalid engine address or request")
            return
        }
        client.newCall(request).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                deliver(null, "$UNREACHABLE at ${c.host}:${c.port}: ${e.message}")
            }

            override fun onResponse(call: Call, response: Response) {
                try {
                    response.use {
                        val parsed = runCatching { JSONTokener(it.body?.string().orEmpty()).nextValue() }.getOrNull() as? JSONObject
                        when {
                            it.code == 401 -> deliver(null, REFUSED)
                            !it.isSuccessful || parsed?.optBoolean("ok") != true ->
                                deliver(null, parsed?.optJSONObject("error")?.optString("message")?.takeIf { message -> message.isNotBlank() }
                                    ?: if (!it.isSuccessful) "HTTP ${it.code}" else "Invalid engine response")
                            else -> deliver(parsed.opt("data"), null)
                        }
                    }
                } catch (error: IOException) {
                    deliver(null, "$UNREACHABLE: ${error.message}")
                }
            }
        })
    }

    fun socket(c: Connection, path: String, listener: WebSocketListener): WebSocket =
        client.newWebSocket(
            Request.Builder().url(c.wsBase + path).header("Authorization", "Bearer ${c.token}").build(),
            listener,
        )

    /** Device statuses from `/state`. */
    fun devices(state: JSONObject?): List<JSONObject> {
        val arr = state?.optJSONArray("devices") ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.filter { !it.optJSONObject("descriptor")?.optString("id").isNullOrBlank() }
    }

    fun cameras(state: JSONObject?) = devices(state).filter {
        it.getJSONObject("descriptor").optString("kind") == "camera"
    }

    /** Cameras the engine expects frames from over the network (`network: true`). */
    fun networkCameras(state: JSONObject?) = cameras(state).filter {
        it.getJSONObject("descriptor").optString("transport") == "websocket"
    }

    fun id(device: JSONObject): String = device.getJSONObject("descriptor").getString("id")

    fun list(a: Any?): List<JSONObject> =
        (a as? JSONArray)?.let { arr -> (0 until arr.length()).mapNotNull { arr.optJSONObject(it) } } ?: emptyList()
}
