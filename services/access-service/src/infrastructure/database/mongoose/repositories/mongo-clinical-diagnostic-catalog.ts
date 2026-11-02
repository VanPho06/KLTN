import { Types, type QueryFilter } from 'mongoose';
import type {
  ClinicalDiagnosticCatalogReader,
  ClinicalDiagnosticQuery,
  ClinicalDiagnosticService,
} from '../../../../application/ports/clinical-diagnostic-catalog.port.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import {
  ServiceCatalogModel,
  type ServiceCatalogRecord,
} from '../models/service-catalog.model.js';
type Stored = ServiceCatalogRecord & { _id: Types.ObjectId };
const projection = 'facilityId serviceCode name serviceType status version';
function view(r: Stored, facilityId: string): ClinicalDiagnosticService {
  if (
    !(r._id instanceof Types.ObjectId) ||
    !(r.facilityId instanceof Types.ObjectId) ||
    !r.facilityId.equals(facilityId) ||
    r.status !== 'ACTIVE' ||
    !['LAB', 'IMAGING'].includes(r.serviceType) ||
    typeof r.name !== 'string' ||
    !r.name.trim() ||
    r.name.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(r.name) ||
    typeof r.serviceCode !== 'string' ||
    !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(r.serviceCode) ||
    !Number.isSafeInteger(r.version) ||
    r.version < 0 ||
    r.version > 2147483647
  )
    throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Dữ liệu danh mục CLS không hợp lệ');
  return {
    id: r._id.toHexString(),
    facilityId: r.facilityId.toHexString(),
    serviceCode: r.serviceCode,
    name: r.name,
    serviceType: r.serviceType as 'LAB' | 'IMAGING',
    version: r.version,
  };
}
export class MongoClinicalDiagnosticCatalog implements ClinicalDiagnosticCatalogReader {
  async search(facilityId: string, q: ClinicalDiagnosticQuery) {
    const filter: QueryFilter<ServiceCatalogRecord> = {
      facilityId: new Types.ObjectId(facilityId),
      status: 'ACTIVE',
      serviceType: q.serviceType ?? { $in: ['LAB', 'IMAGING'] },
    };
    if (q.q) {
      const re = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: re }, { serviceCode: re }];
    }
    const rows = await ServiceCatalogModel.find(filter)
      .select(projection)
      .sort({ name: 1, _id: 1 })
      .limit(q.limit + 1)
      .maxTimeMS(2000)
      .lean()
      .exec();
    return {
      items: rows.slice(0, q.limit).map((r) => view(r, facilityId)),
      hasMore: rows.length > q.limit,
    };
  }
  async resolve(facilityId: string, ids: readonly string[]) {
    const rows = await ServiceCatalogModel.find({
      facilityId: new Types.ObjectId(facilityId),
      status: 'ACTIVE',
      serviceType: { $in: ['LAB', 'IMAGING'] },
      _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
    })
      .select(projection)
      .limit(50)
      .maxTimeMS(2000)
      .lean()
      .exec();
    return rows.map((r) => view(r, facilityId));
  }
}
