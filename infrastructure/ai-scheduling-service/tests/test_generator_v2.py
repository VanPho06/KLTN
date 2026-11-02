"""V2 generator safety, repeatability, and constraints (synthetic research only)."""
import json
import sys
import unittest
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator_v2 import generate, DEMO_DATABASES
from shms_ai_demo.validation import validate, instant, ref

class TestDataGeneratorV2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data=generate()

    def test_schema_baseline_valid(self):
        self.assertEqual(validate(self.data),[])

    def test_demo_database_isolation(self):
        self.assertEqual(len(set(DEMO_DATABASES.values())),3)
        self.assertTrue(all(n.startswith('shms_ai_demo_v2_') for n in DEMO_DATABASES.values()))

    def test_labeled_sample_size(self):
        counts=Counter(x['status'] for x in self.data['S2']['appointments'])
        self.assertGreaterEqual(counts['COMPLETED']+counts['NO_SHOW'],2000)
        self.assertGreaterEqual(counts['NO_SHOW'],150)
        self.assertGreater(counts['CONFIRMED'],0)
        self.assertGreater(counts['CANCELLED'],0)

    def test_no_visit_for_future_or_no_show(self):
        appointment_status={ref(a['_id']):a['status'] for a in self.data['S2']['appointments']}
        self.assertTrue(all(appointment_status[ref(v['appointmentId'])]=='COMPLETED'
                            for v in self.data['S2']['visits']))

    def test_per_doctor_consultations_not_overlap(self):
        appointments={ref(a['_id']):a for a in self.data['S2']['appointments']}
        entries_by_visit={ref(q['visitId']):q for q in self.data['S2']['queue_entries']}
        per_doctor=defaultdict(list)
        for visit in self.data['S2']['visits']:
            q=entries_by_visit[ref(visit['_id'])]
            a=appointments[ref(visit['appointmentId'])]
            per_doctor[ref(a['practitionerId'])].append((instant(q['inServiceAt']),instant(q['completedAt'])))
        for intervals in per_doctor.values():
            for (_,prev_end),(next_start,_) in zip(sorted(intervals),sorted(intervals)[1:]):
                self.assertLess(prev_end,next_start)

    def test_no_two_patient_bookings_on_one_day(self):
        # This synthetic generator assumes one booked appointment/day/patient.
        seen=set()
        for a in self.data['S2']['appointments']:
            day=instant(a['startAt']).date()
            key=(ref(a['patientId']),day)
            self.assertNotIn(key,seen)
            seen.add(key)

    def test_source_master_data_predates_appointments(self):
        earliest=min(instant(a['createdAt']) for a in self.data['S2']['appointments'])
        for owner, name in [('S1','patients'),('S1','staff'),('S2','facilities'),
                            ('S2','rooms'),('S2','service_catalogs')]:
            self.assertTrue(all(instant(d['createdAt']) <= earliest for d in self.data[owner][name]))

    def test_reproducible(self):
        a=self.data
        b=generate()
        self.assertEqual(json.dumps(a,sort_keys=True,ensure_ascii=False),
                         json.dumps(b,sort_keys=True,ensure_ascii=False))

    def test_source_signal_only_research_assumption(self):
        # Protect only the designed research signal, not claimed clinical behavior.
        by_src=defaultdict(list)
        for ap in self.data['S2']['appointments']:
            if ap['status'] in ('COMPLETED','NO_SHOW'):
                by_src[ap['source']].append(int(ap['status']=='NO_SHOW'))
        rate={k:sum(v)/len(v) for k,v in by_src.items()}
        self.assertGreater(rate['TELEPHONE'],rate['RECEPTIONIST'])

if __name__=='__main__':unittest.main()
