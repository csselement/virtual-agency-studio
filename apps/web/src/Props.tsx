import { useState, type FormEvent } from "react";
import { apiBaseUrl, patchJson, postJson, type ReferenceImage, type ImageAsset } from "./App";
import { refresh } from "./board";

export const categories = ["wardrobe","accessory","location","prop"] as const;
export type Category = typeof categories[number];
export const labels = {wardrobe:"Wardrobe",accessory:"Accessory",location:"Location",prop:"Personal prop"};
export const itemCategory = (r:ReferenceImage)=>r.item?.category ?? "prop";
export type PersonalItem = {
  category?:Category;
  name: string; details: string; contexts: string; note: string;
  mode: "manual" | "occasional" | "archived";
};
const clean = (text:string)=>text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim();

// Stable for the same scene and history. Count bookings, not derivatives or retakes.
export function occasionalItem(items:ReferenceImage[], scene:string, history:ImageAsset[], owner:string, category:Category="prop") {
  const words = " "+clean(scene)+" ";
  if (!words.trim() || /\b(no props?|no objects?|without|empty hands?|nothing else)\b/.test(words)) return;
  if (category==="wardrobe" && /\b(wearing|wears|shirt|apron|sweater|dress|jacket|coat|outfit|suit|hoodie)\b/.test(words)) return;
  if (category==="accessory" && /\b(earrings?|scarf|hat|beanie|necklace|watch)\b/.test(words)) return;
  const bookings = new Map<string,string>();
  for (const a of history.filter(a=>a.character_id===owner && a.kind==="generated_image")
    .sort((a,b)=>b.created_at.localeCompare(a.created_at))) {
    const key = a.prompt_recipe_id || a.id;
    const entries=a.generation_manifest?.continuity as {id:string;category:Category}[]|undefined;
    const legacy=category==="prop" ? (a.generation_manifest?.prop as {id?:string})?.id : undefined;
    if (!bookings.has(key)) bookings.set(key,entries?.find(e=>e.category===category)?.id ?? legacy ?? "");
  }
  const used = [...bookings.values()];
  if (category!=="location" && used.slice(0,category==="prop"?2:1).some(Boolean)) return;
  const pool = items.filter(r=>itemCategory(r)===category && r.role==="prop" && r.status!=="rejected" && r.item?.mode==="occasional" &&
    !used.slice(0,category==="prop"?4:1).includes(r.id) && r.item.contexts.split(",").map(clean)
      .some(t=>t.length>1 && words.includes(" "+t+" ")));
  if (!pool.length) return;
  const seed = Array.from(owner+words+bookings.size).reduce((n,ch)=>(Math.imul(n,31)+ch.charCodeAt(0))>>>0,17);
  // A saved place can recur more often than a particular personal detail.
  const every = category==="location" ? 2 : 3;
  const offset = {location:0,wardrobe:1,accessory:2,prop:0}[category];
  return (seed+offset)%every===0 ? pool[Math.floor(seed/every)%pool.length] : undefined;
}

export function PropLibrary({owner, photos, history, reload}:{
  owner:string; photos:ReferenceImage[]; history:ImageAsset[]; reload:()=>Promise<void>
}) {
  const items=photos.filter(r=>r.role==="prop" && r.status!=="rejected");
  const [category,setCategory]=useState<Category>("wardrobe");
  const group=items.filter(r=>itemCategory(r)===category);
  const [edit,setEdit]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const selected=items.find(r=>r.id===edit);
  const base="/api/characters/"+owner;
  const url=(id:string)=>apiBaseUrl()+base+"/reference-images/"+id+"/file";
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const item={category,...Object.fromEntries(["name","details","note","contexts","mode"].map(k=>[k,String(data.get(k)??"").trim()]))};
    setError("");setBusy(true);
    try {
      if(selected) await patchJson(base+"/props/"+selected.id,item);
      else {
        const file=data.get("photo");
        if(!(file instanceof File) || !file.size) throw Error("Choose a reference photo.");
        const base64=await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve(String(reader.result).split(",")[1]);
          reader.onerror=()=>reject(Error("Cannot read this image."));
          reader.readAsDataURL(file);
        });
        await postJson(base+"/reference-images",{originalName:file.name,mimeType:file.type,base64,role:"prop",status:"experimental",item});
      }
      setEdit("");await reload();refresh();
    }catch(err){setError((err as Error).message)}finally{setBusy(false)}
  }
  return <article className="settings-preview va-props" id="props">
    <div className="section-heading"><h2>Personal library</h2>
      {!edit && <button type="button" onClick={()=>{setError("");setEdit("new")}}>Add item</button>}
    </div>
    <div className="va-library-tabs" role="group" aria-label="Library category">
      {categories.map(k=><button key={k} type="button" disabled={!!edit} aria-pressed={category===k} onClick={()=>setCategory(k)}>
        {{wardrobe:"Wardrobe",accessory:"Accessories",location:"Locations",prop:"Props"}[k]} · {items.filter(r=>itemCategory(r)===k).length}
      </button>)}
    </div>
    {edit ? <form key={edit} onSubmit={save} className="form-stack">
      {selected ? <img className="va-prop-image" src={url(selected.id)} alt={selected.original_name}/> :
        <label>Reference photo<input name="photo" type="file" accept="image/png,image/jpeg,image/webp" required /></label>}
      <div className="va-pair">
        <label>Name<input name="name" maxLength={80} required defaultValue={selected?.item?.name ?? selected?.original_name.replace(/\.[^.]+$/,"")} /></label>
        <label>Appearances<select name="mode" defaultValue={selected?.item?.mode ?? "manual"}>
          <option value="manual">Only when selected</option><option value="occasional">Occasional</option>
          {selected && <option value="archived">Archived</option>}
        </select></label>
      </div>
      <label>Visible details<textarea name="details" required rows={2} maxLength={300} defaultValue={selected?.item?.details} placeholder={category==="location"?"Layout, fixed landmarks, finishes":"Shape, material, signs of wear"} /></label>
      <label>Scene keywords<input name="contexts" maxLength={180} defaultValue={selected?.item?.contexts} placeholder="studio, breakfast, workbench" /></label>
      <label>Personal note<input name="note" maxLength={200} defaultValue={selected?.item?.note} placeholder="Where it came from or how it gets used" /></label>
      {error && <p role="alert">{error}</p>}
      <div className="va-actions"><button className="primary-action" disabled={busy}>Save item</button>
        <button type="button" disabled={busy} onClick={()=>setEdit("")}>Cancel</button></div>
    </form> : group.length ? <div className="va-item-list">{group.map(r=>{
      const uses=history.filter(a=>a.character_id===owner && ((a.generation_manifest?.prop as {id?:string})?.id===r.id ||
        (a.generation_manifest?.continuity as {id:string}[]|undefined)?.some(e=>e.id===r.id)));
      const count=new Set(uses.map(a=>a.prompt_recipe_id??a.id)).size;
      return <div key={r.id} className="va-item-row">
        <a href={url(r.id)} target="_blank" rel="noreferrer"><img className="va-prop-image" src={url(r.id)} alt={r.item?.name ?? r.original_name}/></a>
        <div><strong>{r.item?.name ?? r.original_name}</strong>
          <small>{r.item?.mode==="occasional"?"Occasional":r.item?.mode==="archived"?"Archived":"Manual"} · {count} {count===1?"booking":"bookings"}</small>
          {r.item?.note && <p>{r.item.note}</p>}
          {r.item?.contexts && <small>{r.item.contexts}</small>}
        </div>
        <button type="button" onClick={()=>{setError("");setEdit(r.id)}}>Edit</button>
      </div>
    })}</div> : <p>No references in this category yet.</p>}
  </article>;
}
