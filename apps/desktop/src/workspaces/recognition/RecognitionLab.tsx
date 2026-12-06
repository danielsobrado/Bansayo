import {useEffect,useMemo,useRef,useState} from "react";
import {attemptCsv, decodeLines, MAX_FRAMES, MAX_IMPORT_BYTES, missingBetween, number, TECHNIQUES, type Frame, type Mark} from "./trace";
import {nativeUsb,usbStart,usbStop,usbPoll} from "./usb";
import {PoseView} from "./PoseView";
import {DecisionView} from "./DecisionView";
import {Signals} from "./Signals";
import "./recognition.css";

export function RecognitionLab() {
  const [frames,setFrames]=useState<Frame[]>([]);
  const [index,setIndex]=useState(0), [follow,setFollow]=useState(true), [playing,setPlaying]=useState(false);
  const [serial,setSerial]=useState(""), [live,setLive]=useState(false), [busy,setBusy]=useState(false);
  const [error,setError]=useState(""), [malformed,setMalformed]=useState(0), [dropped,setDropped]=useState(0);
  const [missing,setMissing]=useState(0), [technique,setTechnique]=useState<string>(TECHNIQUES[0]);
  const [limited,setLimited]=useState(false), [joint,setJoint]=useState(25), [marks,setMarks]=useState<Mark[]>([]);
  const capture=useRef<Frame[]>([]), mounted=useRef(false), active=useRef(false);
  const stopping=useRef(false), pendingPoll=useRef<Promise<void>|null>(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;if(active.current)void usbStop().catch(()=>{});};},[]);
  function appendBatch(batch:{lines:string[];dropped:number}) {
    const decoded=decodeLines(batch.lines);
    setMalformed(n=>n+decoded.malformed);setDropped(batch.dropped);
    let lost=0;
    const room=MAX_FRAMES-capture.current.length;
    for(const frame of decoded.frames.slice(0,room)) {
      lost+=missingBetween(capture.current.at(-1),frame);
      capture.current.push(frame);
    }
    if(lost)setMissing(n=>n+lost);
    if(decoded.frames.length>room)setLimited(true);
    if(decoded.frames.length)setFrames([...capture.current]);
  }
  useEffect(()=>{
    if(!live)return;
    let cancelled=false, timer:ReturnType<typeof setTimeout>;
    async function receive(){
      try{
        const batch=await usbPoll(); if(cancelled)return;
        appendBatch(batch);
        if(stopping.current)return;
        if(batch.exited || capture.current.length>=MAX_FRAMES){
          if(batch.exited)setError("ADB ended: "+batch.exited+". Check USB authorization and device selection.");
          if(capture.current.length>=MAX_FRAMES)setLimited(true);
          setLive(false);active.current=false;const final=await usbStop();if(mounted.current)appendBatch(final);return;
        }
      }catch(e){if(!cancelled){setError(String(e));setLive(false);active.current=false;void usbStop().catch(()=>{});}}
    }
    function poll(){
      if(cancelled||stopping.current)return;
      const pending=receive();pendingPoll.current=pending;
      void pending.finally(()=>{
        if(pendingPoll.current===pending)pendingPoll.current=null;
        if(!cancelled&&!stopping.current&&active.current)timer=setTimeout(poll,150);
      });
    }
    poll();return()=>{cancelled=true;clearTimeout(timer);};
  },[live]);
  useEffect(()=>{
    if(!playing||follow)return;
    if(index>=frames.length-1){setPlaying(false);return;}
    const current=frames[index],next=frames[index+1];
    if(!current||!next)return;
    const timer=setTimeout(()=>setIndex(i=>i+1),Math.max(16,Math.min(1000,next.timestamp_ms-current.timestamp_ms)));
    return()=>clearTimeout(timer);
  },[playing,follow,index,frames]);
  const selected=follow?Math.max(0,frames.length-1):Math.min(index,Math.max(0,frames.length-1));
  const frame=frames[selected];
  const attempts=useMemo(()=>frames.flatMap((f,i)=>f.attempt?[i]:[]),[frames]);
  function seek(i:number){setFollow(false);setPlaying(false);setIndex(i);}
  function reset(){capture.current=[];setFrames([]);setMarks([]);setMalformed(0);setDropped(0);setMissing(0);setLimited(false);setIndex(0);setFollow(true);setPlaying(false);setError("");}
  async function start(){
    setBusy(true);setError("");stopping.current=false;
    try{
      await usbStart(serial);active.current=true;
      if(!mounted.current){active.current=false;await usbStop();return;}
      reset();setLive(true);
    }catch(e){if(mounted.current)setError(String(e));}
    finally{if(mounted.current)setBusy(false);}
  }
  async function stop(){
    stopping.current=true;setBusy(true);
    try{
      await pendingPoll.current;
      if(active.current){const batch=await usbStop();active.current=false;if(mounted.current)appendBatch(batch);}
    }catch(e){if(mounted.current)setError(String(e));}
    finally{if(mounted.current){setLive(false);setBusy(false);}}
  }
  async function load(file:File){
    setBusy(true);setError("");
    try{
      if(file.size>MAX_IMPORT_BYTES)throw Error("Recording exceeds 64 MiB");
      const decoded=decodeLines((await file.text()).split(/\r?\n/));
      if(!decoded.frames.length)throw Error("No valid pose frames found");
      if(!mounted.current)return;
      reset();capture.current=decoded.frames.slice(0,MAX_FRAMES);setFrames([...capture.current]);
      setMalformed(decoded.malformed);setLimited(decoded.frames.length>MAX_FRAMES);setFollow(false);
      setMissing(capture.current.reduce((sum,f,i)=>sum+missingBetween(capture.current[i-1],f),0));
    }catch(e){if(mounted.current)setError(String(e));}finally{if(mounted.current)setBusy(false);}
  }
  function download(name:string, contents:string,type:string){
    const url=URL.createObjectURL(new Blob([contents],{type}));const a=document.createElement("a");
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <div className="workspace-page recognition-lab">
    <header className="workspace-heading"><div><span className="eyebrow">Instrumentation / Android standalone</span><h1>Movement Recognition Lab</h1></div>
      <span>{live?"USB capture active":"Offline / replay"}</span></header>
    <div className="recognition-toolbar">
      <label>ADB serial <input value={serial} onChange={e=>setSerial(e.target.value)} disabled={busy||live} placeholder="Automatic"/></label>
      <button disabled={busy||live||!nativeUsb()} onClick={()=>void start()}>Connect USB</button>
      <button disabled={busy||!live} onClick={()=>void stop()}>Stop capture</button>
      <label>Open JSONL <input type="file" accept=".jsonl,.ndjson" disabled={busy||live} onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void load(file);}}/></label>
      <button disabled={!frames.length} onClick={()=>download("recognition-poses.jsonl",frames.map(f=>JSON.stringify(f)).join("\n")+"\n","application/x-ndjson")}>Save poses</button>
      <button disabled={!marks.length} onClick={()=>download("recognition-labels.json",JSON.stringify({schema:"bansayo.solo.labels.v1",marks},null,2),"application/json")}>Save labels</button>
      <button disabled={!attempts.length} title="One row per counted attempt with its nearest label, for classifier training" onClick={()=>download("recognition-attempts.csv",attemptCsv(frames,marks),"text/csv")}>Save attempt features</button>
    </div>
    <p className="subtle">Enable Live USB recognition trace on a debug APK, then start counting. ADB must be on PATH. {nativeUsb()?"":"Browser mode supports recordings only."} No engine required.</p>
    <p className="mono" role="status">{frames.length} frames · {malformed} invalid records · {dropped} host queue drops · {missing} missing pose sequences {limited?"· frame limit reached":""}</p>
    {error&&<p role="alert" className="error">{error}</p>}
    {frame ? <>
      <div className="recognition-summary mono"><strong>L {frame.left} / R {frame.right}</strong><span>{frame.left_phase} / {frame.right_phase}</span><span>{frame.tracking?"Tracking":"Tracking incomplete"}</span><span>Δt {number(frame.trace?.delta_ms,0)} ms</span><span>{frame.source}</span><span>Session {frame.session_id?.slice(0,8)??"unknown"} · #{frame.sequence??"—"}</span></div>
      <div className="recognition-grid"><PoseView frame={frame} joint={joint} select={setJoint}/><Signals frames={frames} index={selected} select={seek}/><DecisionView frame={frame}/></div>
      <section className="recognition-panel">
        <h2>Timeline / reference labels</h2>
        <div className="recognition-toolbar">
          <button onClick={()=>seek(Math.max(0,selected-1))}>Previous frame</button>
          <button onClick={()=>seek(Math.min(frames.length-1,selected+1))}>Next frame</button>
          <button onClick={()=>{if(playing)setPlaying(false);else{setFollow(false);setIndex(selected===frames.length-1?0:selected);setPlaying(true);}}}>{playing?"Pause replay":"Play replay"}</button>
          <button aria-pressed={follow} onClick={()=>{setPlaying(false);setFollow(true);}}>Follow latest</button>
          <label>Technique <select value={technique} onChange={e=>setTechnique(e.target.value)}>{TECHNIQUES.map(t=><option key={t}>{t}</option>)}</select></label>
          {[`Left ${technique.toLowerCase()}`,`Right ${technique.toLowerCase()}`,"Not a kick"].map(label=><button key={label} onClick={()=>setMarks(m=>[...m,{index:selected,label,timestamp_ms:frame.timestamp_ms,source:frame.source,session_id:frame.session_id,sequence:frame.sequence}])}>{label}</button>)}
        </div>
        <input className="recognition-slider" aria-label="Frame index" type="range" min={0} max={Math.max(0,frames.length-1)} value={selected} onChange={e=>seek(Number(e.target.value))}/>
        <p className="mono">Frame {selected+1} / {frames.length} · source time {frame.timestamp_ms} ms {frame.completed?"· COUNTED "+frame.completed:""}</p>
        {attempts.length>0&&<table className="recognition-attempts mono"><caption>Counted attempts (ankle vs hip, torso lengths; 2D projection)</caption>
          <thead><tr><th>Frame</th><th>Leg</th><th>Duration ms</th><th>Peak lift</th><th>Ankle speed /s</th><th>Knee ext °/s</th><th>Straightness</th></tr></thead>
          <tbody>{attempts.map(i=>{const a=frames[i]!.attempt!;return <tr key={i} aria-selected={i===selected}><td><button onClick={()=>seek(i)}>{i+1}</button></td><td>{a.leg}</td><td>{a.duration_ms}</td><td>{number(a.peak_lift)}</td><td>{number(a.peak_ankle_speed)}</td><td>{number(a.peak_knee_extension_dps,0)}</td><td>{number(a.straightness)}</td></tr>;})}</tbody></table>}
        <div className="recognition-events">{marks.map((m,i)=><span key={i}><button onClick={()=>seek(m.index)}>{m.index+1}: {m.label}</button><button aria-label={"Remove label "+(i+1)} onClick={()=>setMarks(old=>old.filter((_,j)=>j!==i))}>×</button></span>)}</div>
      </section>
    </>:<section className="recognition-panel"><h2>Waiting for pose frames</h2><p>Connect the phone via USB or import a previously recorded session.</p></section>}
  </div>;
}
