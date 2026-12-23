import { expect,it } from "vitest";
import { occasionalItem } from "./Props";
import type { ReferenceImage, ImageAsset } from "./App";

const mug={id:"ref_mug",status:"experimental",role:"prop",item:{mode:"occasional",contexts:"studio, tea break"}} as ReferenceImage;
const pick=(scene:string,assets:ImageAsset[]=[],item=mug)=>occasionalItem([item],scene,assets,"owner");
it("selects occasional props sparingly and only in a matching scene",()=>{
  const scenes=Array.from({length:90},(_,i)=>"studio at dusk "+i);
  const hits=scenes.filter(scene=>pick(scene));
  expect(hits.length).toBeGreaterThan(10);
  expect(hits.length).toBeLessThan(50);
  for (const text of hits) {
    expect(pick(text)?.id).toBe(mug.id);
    expect(pick(text.replace("studio","studios"))).toBeUndefined();
    expect(pick(text+" without props")).toBeUndefined();
    for(const mode of ["archived","manual"] as const)
      expect(pick(text,[],{...mug,item:{...mug.item!,mode}})).toBeUndefined();
  }
});
it("keeps retakes together and respects the four-booking break",()=>{
  const frame=(i:number,prop=false)=>({id:String(i),kind:"generated_image",character_id:"owner",created_at:String(i),
    prompt_recipe_id:String(i),generation_manifest:prop?{prop:{id:mug.id}}:{}} as ImageAsset);
  const recent=[frame(0,true),frame(1),frame(2),frame(3),frame(3)];
  const scenes=Array.from({length:90},(_,i)=>"tea break "+i);
  expect(scenes.some(s=>pick(s,recent))).toBe(false);
  expect(scenes.some(s=>pick(s,[...recent,frame(4)]))).toBe(true);
});

it("suggests only matching categories and respects explicit outfit choices",()=>{
  const knit={...mug,item:{...mug.item!,category:"wardrobe" as const}};
  const scenes=Array.from({length:60},(_,i)=>"studio "+i);
  expect(scenes.some(s=>occasionalItem([knit],s,[],"owner","wardrobe"))).toBe(true);
  expect(scenes.some(s=>occasionalItem([knit],s+" wearing an apron",[],"owner","wardrobe"))).toBe(false);
  expect(scenes.some(s=>occasionalItem([knit],s,[],"owner","location"))).toBe(false);
});
