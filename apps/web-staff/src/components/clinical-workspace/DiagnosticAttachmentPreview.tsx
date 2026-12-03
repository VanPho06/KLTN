import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import axios from 'axios';
import {authenticatedGateway} from '../../lib/auth.api';
import {useActionAccess} from '../../lib/action-access';
import {attachmentFilename,attachmentHttpError,validateAttachment,type AttachmentMime} from '../../features/diagnostic-attachment-policy';

type Preview={url:string;mime:AttachmentMime;name:string};
type Purpose='write'|'release'|'amend';
const PERMISSION='dia.result.doctor-read';
const permissionFor=(purpose?:Purpose)=>purpose==='write'?'dia.result.write':purpose==='release'?'dia.result.release':purpose==='amend'?'dia.result.amend':PERMISSION;
function Viewer({assetId,label,close,taskId,purpose,versionId}:{assetId:string;label:string;close:()=>void;taskId?:string;purpose?:Purpose;versionId?:string}){
 const [preview,setPreview]=useState<Preview|null>(null);
 const [error,setError]=useState('');
 const [attempt,setAttempt]=useState(0);
 const closeRef=useRef<HTMLButtonElement>(null);
 const closeCallback=useRef(close);closeCallback.current=close;
 useEffect(()=>{
  const old=document.activeElement;
  closeRef.current?.focus();
  const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')closeCallback.current();};
  document.addEventListener('keydown',onKey);
  return ()=>{document.removeEventListener('keydown',onKey);if(old instanceof HTMLElement&&old.isConnected)old.focus();};
 },[]);
 useEffect(()=>{
  const controller=new AbortController();let disposed=false;let url:string|null=null;
  setPreview(null);setError('');
  void (async()=>{
   try{
    if(!/^[a-f0-9]{24}$/i.test(assetId))throw Error('ID tệp kết quả không hợp lệ.');
    const urlPath=taskId&&purpose?'/diagnostics/tasks/'+encodeURIComponent(taskId)+'/attachments/'+encodeURIComponent(assetId):'/diagnostics/attachments/'+encodeURIComponent(assetId);
    const response=await authenticatedGateway.get<Blob>(urlPath,{responseType:'blob',signal:controller.signal,...(taskId&&purpose?{params:{purpose,...(versionId?{versionId}:{})}}:{})});
    const file=await validateAttachment(response.data);
    if(disposed)return;
    const name=attachmentFilename(assetId,file.mime);
    url=URL.createObjectURL(file.blob);
    setPreview({url,mime:file.mime,name});
   }catch(e){
    if(disposed)return;
    const message=axios.isAxiosError(e)?e.response?await attachmentHttpError(e.response.status,e.response.data):'Không kết nối được S4 hoặc API Gateway.':e instanceof Error?e.message:'Không thể xem tệp kết quả.';
    if(!disposed)setError(message);
   }
  })();
  return ()=>{disposed=true;controller.abort();if(url)URL.revokeObjectURL(url);};
 },[assetId,attempt,taskId,purpose,versionId]);
 return createPortal(<div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/60 p-3" onClick={e=>{if(e.target===e.currentTarget)close();}}>
  <section role="dialog" aria-modal="true" aria-label={'Xem '+label} className="bg-white rounded-xl shadow-xl w-full max-w-6xl max-h-[94vh] flex flex-col overflow-hidden">
   <header className="flex flex-wrap items-center gap-2 justify-between p-4 border-b"><div><h2 className="font-bold text-lg">{label}</h2><p className="text-xs text-slate-500">{taskId?'Tệp tác vụ CLS · S4':'Kết quả đã công bố · S4'}</p></div><button ref={closeRef} type="button" className="btn-soft" onClick={close}>Đóng</button></header>
   {error?<div className="p-5 space-y-3"><p role="alert" className="text-rose-700">{error}</p><button type="button" className="btn-soft" onClick={()=>setAttempt(v=>v+1)}>Thử tải lại tệp</button></div>:!preview?<p role="status" className="p-5">Đang tải tệp kết quả…</p>:<>
    <div className="flex flex-wrap gap-2 p-3 border-b"><a className="btn-primary" href={preview.url} download={preview.name}>Tải xuống</a><a className="btn-soft" href={preview.url} target="_blank" rel="noopener noreferrer">Mở trong tab mới</a><span className="self-center text-xs text-slate-500 break-all">{preview.name}</span></div>
    <div className="overflow-auto bg-slate-100 p-2" style={{height:'min(70vh, 820px)'}}>{preview.mime==='application/pdf'?<iframe className="w-full h-full bg-white" title={label} src={preview.url} referrerPolicy="no-referrer"/>:<img className="mx-auto max-w-full h-auto" src={preview.url} alt={label}/>}</div>
    {preview.mime==='application/pdf'&&<p className="p-2 text-xs text-slate-500">Nếu trình duyệt không hiển thị PDF trong khung, chọn Mở trong tab mới hoặc Tải xuống.</p>}
   </>}
  </section>
 </div>,document.body);
}
export function DiagnosticAttachmentPreview({assetId,label,disabled=false,taskId,purpose,versionId}:{assetId:string;label:string;disabled?:boolean;taskId?:string;purpose?:Purpose;versionId?:string}){
 const access=useActionAccess();const permission=permissionFor(purpose);const allowed=access.can(permission)&&(Boolean(taskId)===Boolean(purpose));const [open,setOpen]=useState(false);
 useEffect(()=>{if(!allowed)setOpen(false);},[allowed]);
 return <><button type="button" className="btn-soft" data-testid={'preview-'+assetId} disabled={disabled||!allowed} onClick={access.protect(permission,()=>setOpen(true))}>Xem {label.toLowerCase()}</button>{open&&allowed&&<Viewer key={`${assetId}:${taskId??""}:${versionId??""}`} assetId={assetId} label={label} taskId={taskId} purpose={purpose} versionId={versionId} close={()=>setOpen(false)}/>}</>;
}
