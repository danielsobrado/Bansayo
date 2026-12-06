import {describe,it,expect} from "vitest";
import {decodeLines,parseLine,segmentBreak} from "./trace";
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
  it("does not join separate or out-of-order pose sources",()=>{
    const a=parseLine(JSON.stringify(pose))!;
    expect(segmentBreak(a,{...a,timestamp_ms:99})).toBe(true);
    expect(segmentBreak(a,{...a,source:"android.rear",timestamp_ms:110})).toBe(true);
    expect(segmentBreak(a,{...a,timestamp_ms:110})).toBe(false);
  });
});
