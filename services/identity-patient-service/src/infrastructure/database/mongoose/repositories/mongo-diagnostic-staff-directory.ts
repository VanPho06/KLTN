import { Types } from 'mongoose';

import { StaffModel } from '../models/staff.model.js';

import type {
  DiagnosticStaffDirectoryPort,
  DiagnosticStaffReference,
  DiagnosticStaffRole
} from '../../../../application/ports/diagnostic-staff-directory.port.js';

export class MongoDiagnosticStaffDirectory
  implements DiagnosticStaffDirectoryPort {

  async findEligible(
    facilityId: string,
    staffId: string,
    role: DiagnosticStaffRole
  ): Promise<DiagnosticStaffReference | null> {
    const row = await StaffModel.findOne({
      _id: new Types.ObjectId(staffId),
      facilityId: new Types.ObjectId(facilityId),
      jobType: role,
      status: 'ACTIVE'
    })
      .select('_id facilityId jobType status')
      .lean()
      .exec();

    if (
      !row ||
      row.jobType !== role ||
      row.status !== 'ACTIVE'
    ) {
      return null;
    }

    return {
      staffId: row._id.toHexString(),
      facilityId: row.facilityId.toString(),
      jobType: role,
      status: 'ACTIVE'
    };
  }
}