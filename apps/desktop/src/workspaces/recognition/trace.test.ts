import {describe,it,expect} from "vitest";
import {decodeLines,parseLine,segmentBreak,missingBetween,attemptCsv} from "./trace";
const pose={schema:"bansayo.solo.pose.v1",source:"android.front",timestamp_ms:100,width:640,height:480,
  landmarks:Array(33).fill(null),left:0,right:0,left_phase:"READY",right_phase:"READY",tracking:true,completed:null};
describe("recognition journal",()=>{
  it("imports legacy poses without inventing trace values",()=>{
    expect(parseLine(JSON.stringify(pose))?.trace).toBeNull();
  });
  it("rejects malformed poses and skips other journal events",()=>{
    const r=decodeLines([JSON.stringify(pose),"{",JSON.stringify({...pose,width:0}),JSON.stringify({schema:"bansayo.solo.imu.v1"})]);
    expect(r.frames).toHaveLength(1);expect(r.malformed).toBe(2);
  });
  it("identifies session boundaries and missing accepted poses",()=>{
    const a=parseLine(JSON.stringify({...pose,session_id:"a",sequence:4}))!;
    const b={...a,timestamp_ms:110,sequence:7};
    expect(missingBetween(a,b)).toBe(2);
    expect(segmentBreak(a,b)).toBe(true);
    expect(missingBetween(a,{...b,session_id:"b"})).toBe(0);
    expect(segmentBreak(a,{...b,session_id:"b",sequence:5})).toBe(true);
    expect(()=>parseLine(JSON.stringify({...pose,sequence:-1}))).toThrow();
  });
  it("does not join separate or out-of-order pose sources",()=>{
    const a=parseLine(JSON.stringify(pose))!;
    expect(segmentBreak(a,{...a,timestamp_ms:99})).toBe(true);
    expect(segmentBreak(a,{...a,source:"android.rear",timestamp_ms:110})).toBe(true);
    expect(segmentBreak(a,{...a,timestamp_ms:110})).toBe(false);
  });
  it("exports counted attempts with the nearest label in the same session",()=>{
    const attempt={leg:"RIGHT",duration_ms:420,peak_lift:0.9,peak_ankle_speed:6.1,peak_knee_extension_dps:800,straightness:0.95};
    const kick=parseLine(JSON.stringify({...pose,session_id:"s",timestamp_ms:2000,completed:"RIGHT",attempt}))!;
    expect(()=>parseLine(JSON.stringify({...pose,attempt:{...attempt,peak_lift:"x"}}))).toThrow();
    const mark=(label:string,t:number,session_id="s")=>({index:0,label,timestamp_ms:t,source:pose.source,session_id});
    const csv=attemptCsv([parseLine(JSON.stringify(pose))!,kick],
      [mark("Right roundhouse kick",500),mark("Right push kick, \"teep\"",1800),mark("Not a kick",2000,"other")]).trim().split("\n");
    expect(csv).toHaveLength(2);
    expect(csv[1]).toBe('s,android.front,2000,RIGHT,420,0.9,6.1,800,0.95,"Right push kick, ""teep"""');
  });
});
