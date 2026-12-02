import { useQuery } from '@tanstack/react-query';
import { Field, SelectBox } from './UI';
import { loadAllDepartmentsForSpecialties } from '../features/specialties-api';
import { loadAllSchedulingSpecialties, loadAllPractitioners, schedulingError } from '../features/scheduling-api';
import { changeHierarchy, doctorsForHierarchy, specialtiesForDepartment, type SchedulingHierarchy } from '../features/scheduling-hierarchy';
export { hierarchyParams, scheduleMatchesHierarchy, type SchedulingHierarchy } from '../features/scheduling-hierarchy';

export function useSchedulingHierarchy() {
  const departments = useQuery({ queryKey: ['s2','scheduling-filter-departments'], queryFn: loadAllDepartmentsForSpecialties });
  const specialties = useQuery({ queryKey: ['s2','scheduling-filter-specialties'], queryFn: loadAllSchedulingSpecialties });
  const doctors = useQuery({ queryKey: ['s2','practitioners'], queryFn: loadAllPractitioners });
  const error = departments.error ?? specialties.error ?? doctors.error;
  return { departments: departments.data ?? [], specialties: specialties.data ?? [], practitioners: doctors.data ?? [], loading: departments.isPending || specialties.isPending || doctors.isPending, error: error ? `Không tải được danh mục bộ lọc: ${schedulingError(error)}` : null };
}
export function SchedulingHierarchyFields({ value, onChange, options }: { value: SchedulingHierarchy; onChange: (value: SchedulingHierarchy) => void; options: ReturnType<typeof useSchedulingHierarchy> }) {
  const specialties = specialtiesForDepartment(options.specialties, value.departmentId);
  const doctors = doctorsForHierarchy(options.practitioners, options.specialties, value);
  const choices = (all: string, items: {value:string;label:string}[], selected: string) => [
    {value:'',label:options.loading ? `${all} (đang tải…)` : all},
    ...items,
    ...(selected && !items.some(i => i.value === selected) ? [{value:selected,label:`${selected} (chưa có trong danh mục)`}] : []),
  ];
  return <>
    <Field label="Khoa"><SelectBox label="Khoa" value={value.departmentId} onChange={id => onChange(changeHierarchy(value,'departmentId',id))} options={choices('Tất cả khoa', options.departments.map(d=>({value:d.id,label:d.name+(d.status==='INACTIVE'?' (Ngừng hoạt động)':'')})),value.departmentId)}/></Field>
    <Field label="Chuyên khoa"><SelectBox label="Chuyên khoa" value={value.specialtyId} onChange={id => onChange(changeHierarchy(value,'specialtyId',id))} options={choices('Tất cả chuyên khoa',specialties.map(s=>({value:s.id,label:s.name+(s.status==='INACTIVE'?' (Ngừng hoạt động)':'')})),value.specialtyId)}/></Field>
    <Field label="Bác sĩ"><SelectBox label="Bác sĩ" value={value.practitionerId} onChange={id => onChange(changeHierarchy(value,'practitionerId',id))} options={choices('Tất cả bác sĩ',doctors.map(d=>({value:d.practitionerId,label:d.fullName})),value.practitionerId)}/></Field>
  </>;
}
