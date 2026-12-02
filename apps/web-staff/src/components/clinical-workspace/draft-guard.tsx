import {createContext,useContext,useEffect,useLayoutEffect,useState,useMemo,type Dispatch,type SetStateAction} from 'react';
export type DirtyRegistry={set:(key:string,dirty:boolean)=>void;any:boolean};
export const DraftGuardContext=createContext<DirtyRegistry|null>(null);
export const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
export function useDirtyFlag(key:string,dirty:boolean){
  const guard=useContext(DraftGuardContext);const set=guard?.set;
  useLayoutEffect(()=>{set?.(key,dirty);return()=>set?.(key,false);},[set,key,dirty]);
}
export function useAnyDirty(){return useContext(DraftGuardContext)?.any??false;}
// A new server object is never silently copied over a dirty draft. If server and draft match,
// the save is acknowledged; if the server changed a different field, the user must reconcile.
export function useServerDraft<T>(key:string,source:T|undefined,initial:T){
  const [state,setState]=useState<{base:T;value:T;initialized:boolean}>(()=>({base:source??initial,value:source??initial,initialized:source!==undefined}));
  const dirty=!same(state.base,state.value);
  const conflict=source!==undefined&&state.initialized&&dirty&&!same(source,state.base)&&!same(source,state.value);
  useLayoutEffect(()=>{if(source===undefined)return;setState(prev=>{
    if(!prev.initialized||same(prev.base,prev.value)||same(source,prev.value))return same(prev.base,source)&&same(prev.value,source)&&prev.initialized?prev:{base:source,value:source,initialized:true};
    return prev;
  });},[source]);
  const setValue:Dispatch<SetStateAction<T>>=next=>setState(prev=>({...prev,value:typeof next==='function'?(next as (v:T)=>T)(prev.value):next}));
  const reset=()=>{if(source!==undefined)setState({base:source,value:source,initialized:true});};
  useDirtyFlag(key,dirty);
  return {value:state.value,setValue,dirty,conflict,reset};
}
export function DraftStatus({draft}:{draft:{dirty:boolean;conflict:boolean;reset:()=>void}}){return draft.conflict?<div role="alert" className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm mb-3 text-amber-900">Máy chủ đã thay đổi nội dung này. Bản đang nhập được giữ nguyên; hãy đối chiếu trước khi tải bản mới. <button type="button" className="underline font-semibold" onClick={()=>{if(window.confirm('Bỏ nội dung đang nhập và dùng dữ liệu máy chủ?'))draft.reset();}}>Bỏ thay đổi và tải bản mới</button></div>:draft.dirty?<div className="text-xs font-medium text-amber-700 mb-2">● Có thay đổi chưa lưu</div>:null;}
export function useDebounced<T>(value:T,delay=350){const [out,setOut]=useState(value);useEffect(()=>{const t=window.setTimeout(()=>setOut(value),delay);return()=>window.clearTimeout(t);},[value,delay]);return out;}
