import { CatalogError } from '../errors/catalog.error.js';
import type { CreateServiceCatalogInput, ServiceCatalogPatch, ServiceCatalogQuery } from '../ports/service-catalog.repository.js';
import { SERVICE_TYPES, serviceNeedsSpecialty, isServiceRoomPolicyValid, type ServiceType } from '../../domain/catalog/service-catalog.policy.js';
import { mutationId } from './catalog-mutation.js';
function bad(message:string):never {throw new CatalogError('INVALID_INPUT',message);}
function obj(value:unknown,keys:readonly string[]):Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('Body phải là một JSON object');
  const body = value as Record<string,unknown>;
  for (const key of Object.keys(body)) if (!keys.includes(key)) bad(`Trường không được phép: ${key.slice(0,80)}`);
  return body;
}
function text(value:unknown,field:string,max:number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f]/.test(value)) bad(`${field} phải là chuỗi 1–${max} ký tự, không có ký tự điều khiển`);
  return value.trim();
}
function integer(value:unknown,field:string,min:number,max:number):number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) bad(`${field} phải là số nguyên ${min}–${max}`);
  return value;
}
function boolean(value:unknown):boolean {if (typeof value !== 'boolean') bad('requiresRoom phải là boolean');return value;}
function type(value:unknown):ServiceType {
  if (typeof value !== 'string' || !(SERVICE_TYPES as readonly string[]).includes(value)) bad('serviceType không hợp lệ');
  return value as ServiceType;
}
export function parseCreateService(body:unknown):CreateServiceCatalogInput {
  const b = obj(body,['serviceCode','name','serviceType','departmentId','specialtyId','durationMinutes','requiresRoom']);
  const serviceCode = b.serviceCode === undefined ? '' : text(b.serviceCode,'serviceCode',40).toUpperCase();
  if (serviceCode && !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(serviceCode)) bad('serviceCode chỉ dùng A–Z, 0–9, _ và -, bắt đầu bằng chữ/số');
  if (/^SVC-[0-9]{6}$/.test(serviceCode)) bad('Dải mã SVC do hệ thống cấp');
  const serviceType = type(b.serviceType);
  const specialtyId = b.specialtyId == null ? null : mutationId(b.specialtyId);
  if (serviceNeedsSpecialty(serviceType) && !specialtyId) bad('EXAM/TELECONSULT cần specialtyId để đặt bác sĩ theo chuyên khoa');
  const requiresRoom = b.requiresRoom === undefined ? serviceType !== 'TELECONSULT' : boolean(b.requiresRoom);
  if (!isServiceRoomPolicyValid(serviceType,requiresRoom)) bad('TELECONSULT phải có requiresRoom=false');
  return {serviceCode,name:text(b.name,'name',200),serviceType,
    departmentId:b.departmentId == null ? null : mutationId(b.departmentId),specialtyId,
    durationMinutes:b.durationMinutes === undefined ? 30 : integer(b.durationMinutes,'durationMinutes',1,1440),requiresRoom};
}
export function parseServicePatch(body:unknown) {
  const b = obj(body,['expectedVersion','name','durationMinutes','requiresRoom']);
  const fields:ServiceCatalogPatch = {};
  if ('name' in b) fields.name = text(b.name,'name',200);
  if ('durationMinutes' in b) fields.durationMinutes = integer(b.durationMinutes,'durationMinutes',1,1440);
  if ('requiresRoom' in b) fields.requiresRoom = boolean(b.requiresRoom);
  if (!Object.keys(fields).length) bad('Cần ít nhất một trường cần sửa');
  return {expectedVersion:integer(b.expectedVersion,'expectedVersion',0,2147483646),fields};
}
export function parseServiceStatus(body:unknown):{expectedVersion:number;status:'ACTIVE'|'INACTIVE';reason:string} {
  const b = obj(body,['expectedVersion','status','reason']);
  if (b.status !== 'ACTIVE' && b.status !== 'INACTIVE') bad('status chỉ nhận ACTIVE/INACTIVE');
  return {expectedVersion:integer(b.expectedVersion,'expectedVersion',0,2147483646),status:b.status,reason:text(b.reason,'reason',500)};
}
export function parseServiceQuery(value:unknown):ServiceCatalogQuery {
  function invalid(message:string):never {throw new CatalogError('INVALID_QUERY',message);}
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('Query không hợp lệ');
  const raw = value as Record<string,unknown>;
  const allowed = ['page','limit','q','status','serviceType','departmentId','specialtyId','requiresRoom'];
  for (const [key,v] of Object.entries(raw)) if (!allowed.includes(key) || typeof v !== 'string') invalid('Query lặp hoặc chứa trường không hợp lệ');
  function page(key:'page'|'limit',fallback:number,max:number) {
    const v = raw[key]; if (v === undefined) return fallback;
    if (typeof v !== 'string' || !/^[1-9][0-9]*$/.test(v) || Number(v) > max) invalid(`${key} nằm ngoài giới hạn`);
    return Number(v);
  }
  const query:ServiceCatalogQuery = {page:page('page',1,1000),limit:page('limit',20,50)};
  if (raw.q !== undefined) {if (typeof raw.q !== 'string' || !raw.q.trim() || raw.q.trim().length > 80) invalid('q phải có 1–80 ký tự');query.q = raw.q.trim();}
  if (raw.status !== undefined) {if (raw.status !== 'ACTIVE' && raw.status !== 'INACTIVE') invalid('status không hợp lệ');query.status = raw.status;}
  if (raw.serviceType !== undefined) {if (typeof raw.serviceType !== 'string' || !(SERVICE_TYPES as readonly string[]).includes(raw.serviceType)) invalid('serviceType không hợp lệ');query.serviceType = raw.serviceType as ServiceType;}
  for (const key of ['departmentId','specialtyId'] as const) if (raw[key] !== undefined) {
    const id = raw[key]; if (typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id)) invalid(`${key} không hợp lệ`);
    query[key] = id.toLowerCase();
  }
  if (raw.requiresRoom !== undefined) {if (raw.requiresRoom !== 'true' && raw.requiresRoom !== 'false') invalid('requiresRoom chỉ nhận true/false');query.requiresRoom = raw.requiresRoom === 'true';}
  return query;
}
