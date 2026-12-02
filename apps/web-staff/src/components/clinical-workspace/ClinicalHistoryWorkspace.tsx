import {useState,useEffect} from 'react';
import {useQuery} from '@tanstack/react-query';
import {BookOpen,FileCheck2,ShieldAlert,Activity,ChevronRight} from 'lucide-react';
import {Panel,Modal,Field} from '../UI';
import {useActionAccess} from '../../lib/action-access';
import {clinicalApi,clinicalError,type SignedClinicalVersion,type DraftContent,type Diagnosis,type Observation,type PatientAlert} from '../../features/clinical-api';
import {useDirtyFlag,same} from './draft-guard';
import {when,clinicalLabels,observationLabel,observationText} from './display';
export type Perform=(work:()=>Promise<unknown>,message:string)=>Promise<boolean>;
const fields=Object.keys(clinicalLabels) as (keyof DraftContent)[];
function ErrorText({error}:{error:unknown}){return error?<div role="alert" className="rounded-lg p-3 bg-rose-50 text-rose-700 text-sm">{clinicalError(error)}</div>:null;}
export function SnapshotView({v}:{v:SignedClinicalVersion}){return <div className="space-y-4 text-sm">
 <div className="flex flex-wrap gap-2 items-center"><span className="rounded-full px-3 py-1 bg-emerald-50 text-emerald-800 font-semibold">Bản ký V{v.versionNumber}</span><span className="text-slate-500">{when(v.signedAt)}</span></div>
 {v.amendmentReason&&<div className="rounded-xl bg-amber-50 p-3"><b>Lý do đính chính:</b> {v.amendmentReason}</div>}
 <div className="grid lg:grid-cols-2 gap-3">{fields.map(k=><div className="rounded-xl border p-3" key={k}><b>{clinicalLabels[k]}</b><p className="whitespace-pre-wrap mt-2 text-slate-600">{v.contentSnapshot[k]||'—'}</p></div>)}</div>
 <div><h4 className="font-bold mb-2">Chẩn đoán đã ký</h4>{v.diagnoses.length?v.diagnoses.map(d=><div key={d.itemId} className="border-b py-2">{d.type==='PRIMARY'?'Chính':'Phụ'} · {d.code||'Không mã'} · {d.text}</div>):<p className="text-slate-500">Không có chẩn đoán cấu trúc trong bản này.</p>}</div>
 <div><h4 className="font-bold mb-2 flex gap-2"><Activity size={16}/>Sinh hiệu tại bản ký</h4>{v.observationSnapshot===null?<p>Phiên bản cũ không chứa snapshot sinh hiệu.</p>:!v.observationSnapshot.length?<p>Không có dữ liệu sinh hiệu.</p>:<div className="grid sm:grid-cols-2 gap-2">{v.observationSnapshot.map(o=><div key={o.id} className="rounded-xl bg-slate-50 border p-3"><div className="text-xs text-slate-500">{observationLabel(o.observationType)}</div><b className="text-base">{observationText(o)}</b><p className="text-xs mt-1">Đo: {when(o.measuredAt)}</p>{o.correctionOfId&&<p className="text-xs text-amber-800 mt-1">Đã đính chính · {o.correctionReason}</p>}</div>)}</div>}</div>
 <div><h4 className="font-bold mb-2 flex gap-2"><ShieldAlert size={16}/>Cảnh báo tại thời điểm ký gốc</h4>{v.alertSnapshot===null?<p>Phiên bản cũ không chứa snapshot cảnh báo.</p>:!v.alertSnapshot.length?<p>Không có cảnh báo trong bản gốc.</p>:v.alertSnapshot.map(a=>{const x=v.historicalAlertOverlay?.find(o=>o.targetId===a.id);return <div key={a.id} className="border rounded-xl p-3 mb-2"><div className="text-xs text-slate-500">{a.alertType} · {a.severity}</div><b>{a.description}</b>{x&&<div className="bg-amber-50 rounded-lg p-2 mt-2"><b>{x.action==='VOID'?'Ghi nhận nhập nhầm trong bản lịch sử':'Nội dung đính chính: '+x.content?.description}</b>{x.content&&<p>{x.content.alertType} · {x.content.severity}</p>}<p className="text-xs mt-1">{x.reason} · {when(x.correctedAt)}</p></div>}</div>})}<p className="text-xs text-slate-500">Không dùng thông tin lịch sử để thay thế danh sách cảnh báo đang có hiệu lực.</p></div>
 </div>}
type ObsEdit={action:'KEEP'|'CORRECT'|'VOID';a:string;b:string;reason:string};
type AlertEdit={action:'KEEP'|'CORRECT'|'VOID';description:string;alertType:PatientAlert['alertType'];severity:PatientAlert['severity'];code:string|null;reason:string};
type Base={signed:SignedClinicalVersion;recordVersion:number;visitVersion:number};
function AmendmentEditor({base,latest,visitId,busy,perform,onClose}:{base:Base;latest?:Base;visitId:string;busy:boolean;perform:Perform;onClose:()=>void}){
 const access=useActionAccess(); const [tab,setTab]=useState('record'); const [content,setContent]=useState({...base.signed.contentSnapshot}); const [diagnoses,setDiagnoses]=useState(base.signed.diagnoses.map(x=>({...x}))); const [obs,setObs]=useState<Record<string,ObsEdit>>({});const [alerts,setAlerts]=useState<Record<string,AlertEdit>>({});const [reason,setReason]=useState('');const [confirmed,setConfirmed]=useState(false);
 const old=base.signed;const stale=!latest||latest.signed.id!==old.id||latest.recordVersion!==base.recordVersion||latest.visitVersion!==base.visitVersion;
 const activeObs=(old.observationSnapshot??[]).flatMap(o=>{const x=obs[o.id];return x&&x.action!=='KEEP'?[{o,x}]:[];});
 const activeAlerts=(old.alertSnapshot??[]).flatMap(a=>{const x=alerts[a.id];return x&&x.action!=='KEEP'?[{a,x}]:[];});
 const changed=fields.filter(k=>content[k]!==old.contentSnapshot[k]);const diagnosisChanged=!same(diagnoses,old.diagnoses);
 const dirty=changed.length>0||diagnosisChanged||activeObs.length>0||activeAlerts.length>0||!!reason.trim();useDirtyFlag('amendment',dirty);
 const permissions=['cln.record.amend',...new Set(activeObs.map(({x})=>x.action==='CORRECT'?'cln.observation.correct':'cln.observation.void')),...new Set(activeAlerts.map(({x})=>x.action==='CORRECT'?'cln.alert.update':'cln.alert.void'))];
 const valid= !stale&&old.snapshotSchemaVersion===4&&reason.trim().length>=3&&fields.filter(k=>k!=='followUp').every(k=>content[k].trim())&&diagnoses.length>0&&diagnoses.filter(d=>d.type==='PRIMARY').length===1&&diagnoses.every(d=>d.text.trim())&&activeObs.every(({o,x})=>x.reason.trim().length>=5&&(x.action==='VOID'||x.a.trim()&&Number.isFinite(Number(x.a))&&(o.observationType!=='BLOOD_PRESSURE'||x.b.trim()&&Number.isFinite(Number(x.b)))))&&activeAlerts.every(({x})=>x.reason.trim().length>=5&&(x.action==='VOID'||x.description.trim()))&&(changed.length>0||diagnosisChanged||activeObs.length>0||activeAlerts.length>0);
 const editObs = (
    o: Observation,
    patch: Partial<ObsEdit>
) => {
    setConfirmed(false);

    setObs(p => {
        const current: ObsEdit = p[o.id] ?? {
            action: 'KEEP',
            a: String(
                o.value.number ??
                o.value.systolic ??
                ''
            ),
            b: String(o.value.diastolic ?? ''),
            reason: '',
        };

        return {
            ...p,
            [o.id]: {
                ...current,
                ...patch,
            },
        };
    });
};
const editAlert = (
    a: PatientAlert,
    patch: Partial<AlertEdit>
) => {
    setConfirmed(false);

    setAlerts(p => {
        const historicalContent =
            old.historicalAlertOverlay?.find(
                x => x.targetId === a.id
            )?.content;

        const current: AlertEdit = p[a.id] ?? {
            action: 'KEEP',
            description: a.description,
            alertType: a.alertType,
            severity: a.severity,
            code: a.code,
            reason: '',
            ...historicalContent,
        };

        return {
            ...p,
            [a.id]: {
                ...current,
                ...patch,
            },
        };
    });
};
 const save=async()=>{if(!valid||!confirmed||busy||!access.canNow(permissions))return;const body={expectedVersion:base.recordVersion,expectedVisitVersion:base.visitVersion,expectedSignedVersionId:old.id,contentSnapshot:content,diagnoses,amendmentReason:reason,confirmed:true,observationCorrections:activeObs.map(({o,x})=>({targetId:o.id,observationType:o.observationType,action:x.action,reason:x.reason,...(x.action==='CORRECT'?{value:o.observationType==='BLOOD_PRESSURE'?{systolic:Number(x.a),diastolic:Number(x.b),unit:o.value.unit}:{number:Number(x.a),unit:o.value.unit}}:{})})),historicalAlertCorrections:activeAlerts.map(({a,x})=>({targetId:a.id,action:x.action,reason:x.reason,...(x.action==='CORRECT'?{content:{alertType:x.alertType,severity:x.severity,description:x.description,code:x.code}}:{})}))};if(await perform(()=>clinicalApi.amendRecord(visitId,body,crypto.randomUUID()),'Đã ký bản đính chính mới; bản gốc được bảo toàn.'))onClose();};
 return <Panel title={`Bản nháp đính chính V${old.versionNumber+1}`} icon={<FileCheck2 size={18}/>}><fieldset disabled={busy} className="space-y-4 min-w-0">
 <div className="rounded-xl p-3 bg-blue-50 text-sm text-blue-900">Nháp chỉ giữ trong phiên làm việc; chưa lưu máy chủ cho đến khi ký. Không mở lại lượt khám, không thay đổi đơn thuốc/CLS. Cảnh báo lịch sử tách khỏi cảnh báo hiện tại.</div>
 {stale&&<div role="alert" className="bg-amber-50 text-amber-900 p-3 rounded-xl text-sm">Bản ký hoặc version đã thay đổi. Giữ nguyên bản nháp này để đối chiếu; hủy và mở bản mới trước khi ký.</div>}
 <div className="flex flex-wrap gap-2">{[['record','Phiếu khám'],['diagnosis','Chẩn đoán'],['vitals','Sinh hiệu'],['alerts','Cảnh báo lịch sử'],['review','So sánh & ký']].map(([k,l])=><button key={k} type="button" className={tab===k?'btn-primary':'btn-soft'} onClick={()=>setTab(k)}>{l}</button>)}</div>
 {tab==='record'&&<div className="grid lg:grid-cols-2 gap-3">{fields.map(k=><Field key={k} label={clinicalLabels[k]} required={k!=='followUp'}><textarea className="textarea" maxLength={4000} value={content[k]} onChange={e=>{setConfirmed(false);setContent(p=>({...p,[k]:e.target.value}));}}/></Field>)}</div>}
 {tab==='diagnosis'&&<><div className="space-y-2">{diagnoses.map(d=><div key={d.itemId} className="rounded-xl border p-3 grid sm:grid-cols-[100px_110px_1fr_auto] gap-2"><select aria-label="Loại chẩn đoán" className="field" value={d.type} onChange={e=>{setConfirmed(false);const type=e.target.value as Diagnosis['type'];setDiagnoses(p=>p.map(x=>({...x,type:x.itemId===d.itemId?type:type==='PRIMARY'&&x.type==='PRIMARY'?'SECONDARY':x.type})));}}><option value="PRIMARY">Chính</option><option value="SECONDARY">Phụ</option></select><input aria-label="Mã ICD" className="field" value={d.code??''} onChange={e=>{setConfirmed(false);setDiagnoses(p=>p.map(x=>x.itemId===d.itemId?{...x,code:e.target.value||null}:x));}}/><input aria-label="Chẩn đoán" className="field" maxLength={500} value={d.text} onChange={e=>{setConfirmed(false);setDiagnoses(p=>p.map(x=>x.itemId===d.itemId?{...x,text:e.target.value}:x));}}/><button type="button" className="btn-soft" onClick={()=>{setConfirmed(false);setDiagnoses(p=>p.filter(x=>x.itemId!==d.itemId));}}>Bỏ</button></div>)}</div><button className="btn-soft" type="button" disabled={diagnoses.length>=50} onClick={()=>{setConfirmed(false);setDiagnoses(p=>[...p,{itemId:crypto.randomUUID(),code:null,text:'',type:p.some(x=>x.type==='PRIMARY')?'SECONDARY':'PRIMARY'}]);}}>Thêm chẩn đoán</button></>}
 {tab==='vitals'&&<div className="space-y-3">{!old.observationSnapshot?.length&&<p className="text-sm text-slate-500">Không có sinh hiệu trong bản ký để đính chính.</p>}{old.observationSnapshot?.map(o=>{const x=obs[o.id]??{action:'KEEP',a:String(o.value.number??o.value.systolic??''),b:String(o.value.diastolic??''),reason:''};return <div key={o.id} className="border rounded-xl p-3 space-y-2"><b>{observationLabel(o.observationType)} · {observationText(o)}</b><p className="text-xs text-slate-500">Đo: {when(o.measuredAt)} (giữ nguyên thời điểm đo gốc)</p><select aria-label="Thao tác sinh hiệu" className="field" value={x.action} onChange={e=>editObs(o,{action:e.target.value as ObsEdit['action']})}><option value="KEEP">Giữ nguyên</option><option value="CORRECT" disabled={!access.can('cln.observation.correct')}>Sửa giá trị nhập nhầm</option><option value="VOID" disabled={!access.can('cln.observation.void')}>Đánh dấu nhập nhầm</option></select>{x.action==='CORRECT'&&<div className="grid sm:grid-cols-2 gap-2"><Field label={o.observationType==='BLOOD_PRESSURE'?'Tâm thu':'Giá trị mới'}><input className="field" type="number" step="any" value={x.a} onChange={e=>editObs(o,{a:e.target.value})}/></Field>{o.observationType==='BLOOD_PRESSURE'&&<Field label="Tâm trương"><input className="field" type="number" value={x.b} onChange={e=>editObs(o,{b:e.target.value})}/></Field>}</div>}{x.action!=='KEEP'&&<Field label="Lý do (ít nhất 5 ký tự)"><input className="field" maxLength={2000} value={x.reason} onChange={e=>editObs(o,{reason:e.target.value})}/></Field>}</div>})}</div>}
 {tab==='alerts'&&<div className="space-y-3">{!old.alertSnapshot?.length&&<p>Không có cảnh báo lịch sử để đính chính.</p>}{old.alertSnapshot?.map(a=>{const prior=old.historicalAlertOverlay?.find(x=>x.targetId===a.id);const x=alerts[a.id]??{action:'KEEP',description:prior?.content?.description??a.description,alertType:prior?.content?.alertType??a.alertType,severity:prior?.content?.severity??a.severity,code:prior?.content?.code??a.code,reason:''};return <div key={a.id} className="rounded-xl border p-3 space-y-2"><b>{a.description}</b>{prior&&<p className="text-sm text-amber-800">Đính chính trước: {prior.action==='VOID'?'Nhập nhầm':prior.content?.description}</p>}<select aria-label="Thao tác cảnh báo" className="field" value={x.action} onChange={e=>editAlert(a,{action:e.target.value as AlertEdit['action']})}><option value="KEEP">Giữ nguyên</option><option value="CORRECT" disabled={!access.can('cln.alert.update')}>Đính chính lịch sử</option><option value="VOID" disabled={!access.can('cln.alert.void')}>Đánh dấu nhập nhầm lịch sử</option></select>{x.action==='CORRECT'&&<><Field label="Loại"><select className="field" value={x.alertType} onChange={e=>editAlert(a,{alertType:e.target.value as AlertEdit['alertType']})}>{['ALLERGY','DRUG_REACTION','CLINICAL_RISK','OTHER'].map(t=><option key={t}>{t}</option>)}</select></Field><Field label="Mức độ"><select className="field" value={x.severity} onChange={e=>editAlert(a,{severity:e.target.value as AlertEdit['severity']})}>{['LOW','MODERATE','HIGH','CRITICAL','UNSPECIFIED'].map(t=><option key={t}>{t}</option>)}</select></Field><Field label="Mã (nếu có)"><input className="field" value={x.code??''} maxLength={100} onChange={e=>editAlert(a,{code:e.target.value||null})}/></Field><Field label="Nội dung mới"><textarea className="textarea" maxLength={2000} value={x.description} onChange={e=>editAlert(a,{description:e.target.value})}/></Field></>}{x.action!=='KEEP'&&<Field label="Lý do (ít nhất 5 ký tự)"><input className="field" maxLength={2000} value={x.reason} onChange={e=>editAlert(a,{reason:e.target.value})}/></Field>}</div>})}</div>}
 {tab==='review'&&<div className="space-y-3"><div className="font-semibold">{changed.length} trường nội dung · {diagnosisChanged?'Chẩn đoán thay đổi':'Chẩn đoán giữ nguyên'} · {activeObs.length} sinh hiệu · {activeAlerts.length} cảnh báo lịch sử</div>{changed.map(k=><div key={k} className="border rounded-lg p-3"><b>{clinicalLabels[k]}</b><div className="grid sm:grid-cols-2 gap-2 mt-2"><p className="bg-rose-50 p-2 whitespace-pre-wrap">{old.contentSnapshot[k]||'—'}</p><p className="bg-emerald-50 p-2 whitespace-pre-wrap">{content[k]||'—'}</p></div></div>)}{diagnosisChanged&&<div className="grid sm:grid-cols-2 gap-2"><div className="bg-rose-50 p-3 rounded-lg">{old.diagnoses.map(d=><p key={d.itemId}>{d.type} · {d.code} · {d.text}</p>)}</div><div className="bg-emerald-50 p-3 rounded-lg">{diagnoses.map(d=><p key={d.itemId}>{d.type} · {d.code} · {d.text}</p>)}</div></div>}{activeObs.map(({o,x})=><p key={o.id} className="border p-2 rounded-lg">{observationLabel(o.observationType)}: {observationText(o)} → {x.action==='VOID'?'Nhập nhầm':x.a+(o.observationType==='BLOOD_PRESSURE'?'/'+x.b:'')+' '+o.value.unit} · {x.reason}</p>)}{activeAlerts.map(({a,x})=><p key={a.id} className="border p-2 rounded-lg">{a.description} → {x.action==='VOID'?'Nhập nhầm lịch sử':x.description+' · '+x.severity} · {x.reason}</p>)}<Field label="Lý do chung" required><textarea className="textarea" maxLength={2000} value={reason} onChange={e=>{setConfirmed(false);setReason(e.target.value);}}/></Field><label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Tôi đã kiểm tra toàn bộ thay đổi và xác nhận ký phiên bản mới.</label><button type="button" className="btn-primary" disabled={!valid||!confirmed||busy||!access.can(permissions)} onClick={()=>void save()}>Ký bản đính chính</button></div>}
 <div className="flex justify-between gap-2 border-t pt-3"><span className="text-xs text-slate-500">V{old.versionNumber} → V{old.versionNumber+1} · {dirty?'Có thay đổi':'Chưa thay đổi'}</span><button type="button" className="btn-soft" onClick={()=>{if(!dirty||window.confirm('Bỏ nháp đính chính chưa ký?'))onClose();}}>Hủy nháp</button></div>
 </fieldset></Panel>;
}
export function ClinicalHistoryWorkspace({visitId,visitStatus,recordStatus,busy,perform}:{visitId:string;visitStatus:string;recordStatus:string;busy:boolean;perform:Perform}){
 const access=useActionAccess(); const signedRecord=['SIGNED','AMENDED'].includes(recordStatus);const [page,setPage]=useState(1);const [cursorStack,setCursorStack]=useState<(string|null)[]>([null]);const [selected,setSelected]=useState<{kind:'history'|'version';id:string}|null>(null);const [base,setBase]=useState<Base|null>(null);
 const signed=useQuery({queryKey:['s3',visitId,'signed'],queryFn:()=>clinicalApi.signed(visitId),enabled:signedRecord,retry:false});
 const versions=useQuery({queryKey:['s3',visitId,'versions',page],queryFn:()=>clinicalApi.versions(visitId,page),enabled:signedRecord,retry:false});
 const cursor=cursorStack[cursorStack.length-1]??null;
 const history=useQuery({queryKey:['s3',visitId,'history',cursor],queryFn:()=>clinicalApi.history(visitId,cursor),enabled:access.can('cln.history.read'),retry:false});
 const detail=useQuery({queryKey:['s3',visitId,'history-detail',selected?.kind,selected?.id],queryFn:()=>selected!.kind==='history'?clinicalApi.historyDetail(visitId,selected!.id):clinicalApi.version(visitId,selected!.id),enabled:!!selected,retry:false});
 const latest=signed.data&&versions.data&&versions.data.latestSignedVersionId===signed.data.id&&!signed.isError&&!versions.isError?{signed:signed.data,recordVersion:versions.data.recordVersion,visitVersion:versions.data.visitVersion}:undefined;
 const mayAmend=!!latest&&latest.signed.snapshotSchemaVersion===4&&['CLINICALLY_COMPLETED','CLOSED'].includes(visitStatus)&&access.can('cln.record.amend');
 return <div className="space-y-4">
 {signedRecord&&<Panel title="Phiếu khám đã ký" icon={<FileCheck2 size={18}/>} action={<button type="button" className="btn-soft" disabled={!mayAmend||busy||!!base||signed.isFetching||versions.isFetching} onClick={()=>{if(latest&&access.canNow('cln.record.amend'))setBase(latest);}}>Tạo bản đính chính</button>}><ErrorText error={signed.error}/>{signed.isPending&&<p>Đang tải bản ký...</p>}{signed.data&&<SnapshotView v={signed.data}/>}</Panel>}
 {base&&<AmendmentEditor base={base} latest={latest} visitId={visitId} busy={busy} perform={perform} onClose={()=>setBase(null)}/>}
 {signedRecord&&<Panel title="Các phiên bản đã ký và đính chính" icon={<FileCheck2 size={18}/>}><ErrorText error={versions.error}/>{versions.data?.items.map(v=><button key={v.signedVersionId} type="button" className="w-full text-left border rounded-xl p-3 mb-2 flex items-center gap-2 hover:bg-slate-50" onClick={()=>setSelected({kind:'version',id:v.signedVersionId})}><div className="flex-1"><b>Phiên bản V{v.versionNumber}</b> {v.isCurrent&&<span className="text-emerald-700 text-xs">Hiện tại</span>}<div className="text-xs text-slate-500">{when(v.signedAt)} · {v.amendmentReason??'Bản gốc'}</div></div><ChevronRight size={16}/></button>)}<div className="flex gap-2"><button type="button" className="btn-soft" disabled={page<=1||versions.isFetching} onClick={()=>setPage(p=>p-1)}>Trước</button><span className="text-sm self-center">Trang {page}</span><button type="button" className="btn-soft" disabled={!versions.data?.pagination.hasMore||versions.isFetching} onClick={()=>setPage(p=>p+1)}>Sau</button></div></Panel>}
 <Panel title="Lịch sử phiếu khám của bệnh nhân" icon={<BookOpen size={18}/>}><p className="text-xs text-slate-500 mb-3">Các lượt khám khác của cùng bệnh nhân đã ký. Phiếu của lượt đang mở hiển thị ở trên.</p>{!access.can('cln.history.read')?<p className="text-sm">Chưa có quyền xem bệnh sử.</p>:<><ErrorText error={history.error}/>{history.isPending&&<p>Đang tải lịch sử...</p>}{history.data?.items.length===0&&<p className="py-5 text-center text-slate-500">Không có lịch sử bệnh án đã ký.</p>}{history.data?.items.map(h=><button type="button" key={h.clinicalRecordId} className="w-full text-left pl-4 border-l-2 border-blue-300 rounded-r-xl bg-slate-50 p-3 mb-3" onClick={()=>setSelected({kind:'history',id:h.clinicalRecordId})}><div className="flex gap-2 items-center"><b>{when(h.signedAt)}</b><span className="text-xs text-emerald-700">V{h.versionNumber}</span><ChevronRight className="ml-auto" size={16}/></div><p className="text-sm mt-1">{h.chiefComplaintSummary||'—'}</p><p className="text-xs text-slate-500 mt-1">{h.assessmentSummary||'—'}</p></button>)}<div className="flex gap-2"><button type="button" className="btn-soft" disabled={cursorStack.length===1||history.isFetching} onClick={()=>setCursorStack(p=>p.slice(0,-1))}>Mới hơn</button><button type="button" className="btn-soft" disabled={!history.data?.pagination.nextCursor||history.isFetching} onClick={()=>{const next=history.data?.pagination.nextCursor;if(next)setCursorStack(p=>[...p,next]);}}>Cũ hơn</button></div></>}</Panel>
 <Modal open={!!selected} onClose={()=>setSelected(null)} title="Chi tiết bản ký" size="xl"><ErrorText error={detail.error}/>{detail.isLoading&&<p>Đang tải...</p>}{detail.data&&!detail.isError&&<SnapshotView v={detail.data.signedVersion}/>}</Modal>
 </div>;
}
