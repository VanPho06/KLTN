import sys,unittest,copy
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator import generate,counts
from shms_ai_demo.validation import validate

class TestSchemaAndRelations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):cls.data=generate()

    def test_baseline_valid(self):
        self.assertEqual([],validate(self.data))

    def test_repeatability(self):
        self.assertEqual(counts(self.data),counts(generate()))
        self.assertEqual(self.data['S2']['appointments'],generate()['S2']['appointments'])

    def test_future_does_not_have_visit(self):
        a=self.data['S2']['appointments']
        self.assertTrue(any(x['status']=='CONFIRMED' for x in a))
        visit_ids={x['appointmentId']['$oid'] for x in self.data['S2']['visits']}
        self.assertFalse(any(x['_id']['$oid'] in visit_ids for x in a if x['status'] in ('NO_SHOW','CANCELLED','CONFIRMED')))

    def test_bad_slot_overbooking_detected(self):
        bad=copy.deepcopy(self.data)
        bad['S2']['appointment_slots'][0]['reservedCount']=10
        self.assertTrue(any('reservedCount' in e for e in validate(bad)))

    def test_broken_logical_reference_detected(self):
        bad=copy.deepcopy(self.data)
        bad['S2']['appointments'][0]['patientId']={'$oid':'f'*24}
        self.assertTrue(any('missing patient' in e for e in validate(bad)))

    def test_new_field_not_in_v2_baseline_detected(self):
        bad=copy.deepcopy(self.data)
        bad['S2']['appointments'][0]['aiPredictionNoShow']=0.62
        self.assertTrue(any('not in v2.0' in e for e in validate(bad)))

if __name__=='__main__':unittest.main()
