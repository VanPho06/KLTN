import type { Practitioner, DoctorSchedule } from './scheduling-api';
import type { Specialty } from './specialties-api';

export interface SchedulingHierarchy { departmentId: string; specialtyId: string; practitionerId: string; }
export function hierarchyParams(value: SchedulingHierarchy) {
  return {
    ...(value.departmentId ? { departmentId: value.departmentId } : {}),
    ...(value.specialtyId ? { specialtyId: value.specialtyId } : {}),
    ...(value.practitionerId ? { practitionerId: value.practitionerId } : {}),
  };
}
export function specialtiesForDepartment(specialties: Specialty[], departmentId: string) {
  return specialties.filter(s => !departmentId || s.departmentId === departmentId);
}
export function doctorsForHierarchy(doctors: Practitioner[], specialties: Specialty[], value: SchedulingHierarchy) {
  if (!value.departmentId && !value.specialtyId) return doctors;
  const allowed = new Set(specialtiesForDepartment(specialties, value.departmentId).filter(s => !value.specialtyId || s.id === value.specialtyId).map(s => s.id));
  return doctors.filter(d => d.specialtyIds.some(id => allowed.has(id)));
}
export function changeHierarchy(value: SchedulingHierarchy, key: keyof SchedulingHierarchy, id: string): SchedulingHierarchy {
  if (key === 'departmentId') return { departmentId: id, specialtyId: '', practitionerId: '' };
  if (key === 'specialtyId') return { ...value, specialtyId: id, practitionerId: '' };
  return { ...value, practitionerId: id };
}
export function scheduleMatchesHierarchy(item: Pick<DoctorSchedule,'specialtyId'|'practitionerId'>, value: SchedulingHierarchy, specialties: Specialty[]) {
  return (!value.departmentId || specialties.some(s => s.id === item.specialtyId && s.departmentId === value.departmentId)) &&
    (!value.specialtyId || item.specialtyId === value.specialtyId) && (!value.practitionerId || item.practitionerId === value.practitionerId);
}
