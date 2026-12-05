"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, LoaderCircle } from "lucide-react";
import { useLoadingSignal } from "@/components/loading-provider";
import { money } from "@/lib/format";
import type { ProductVariant } from "@/types";
export function AddToCart({productId, variants = []}:{productId:string; variants?:ProductVariant[]}){
 const selectId=useId();const [variantId,setVariantId]=useState("");
 const selected=variants.find(v=>v.id===variantId);
 const [addedName,setAddedName]=useState("");
 const [pending,setPending]=useState(false),[error,setError]=useState(""),[added,setAdded]=useState(false);
 const router=useRouter();useLoadingSignal(pending);
 async function add(){
  if(pending)return;setPending(true);setError("");setAdded(false);
  try{
   const response=await fetch("/api/cart",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({productId,variantId:variants.length?variantId:undefined})});
   if(response.status===401){router.push("/login?next=%2F");return;}
   const result=await response.json();
   if(!response.ok)throw new Error(result.error??"We couldn't add this item.");
   window.dispatchEvent(new CustomEvent("arrie:cart-count",{detail:result.count}));
   setAdded(true);setAddedName(selected?.name ?? "Item");
  }catch(error){setError(error instanceof Error?error.message:"Please try again.");}
  finally{setPending(false);}
 }
 return <div className={`product-add ${variants.length?"product-variant-add":""}`}>
 {variants.length>0&&<><label htmlFor={selectId} className="small">Choose an option</label><select id={selectId} className="input" value={variantId} disabled={pending} onChange={e=>{setVariantId(e.target.value);setAdded(false);setError("");}}><option value="">Select an option</option>{variants.map(v=><option key={v.id} value={v.id}>{v.name} {"\u2014"} {money(v.price_centavos)}</option>)}</select><strong aria-live="polite">{selected?money(selected.price_centavos):`From ${money(Math.min(...variants.map(v=>v.price_centavos)))}`}</strong></>}
 <button type="button" className="button button-small" disabled={pending || (variants.length>0&&!selected)} onClick={add}>{pending?<LoaderCircle size={16} className="spin"/>:<Plus size={16}/>} {pending?"Adding…":"Add to cart"}</button>{error&&<p role="alert" className="small">{error}</p>}{added&&<span className="small" role="status">{addedName} added to your cart!</span>}</div>;
}
