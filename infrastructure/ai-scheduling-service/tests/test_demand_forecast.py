"""No MongoDB and no real patients are used in these isolated tests."""
import unittest
import sys
from pathlib import Path
from datetime import datetime, timezone
import pandas as pd
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_training.demand import (build_hourly_demand, split_chronological,
                                      validate_features, scores, LABEL)


def date_obj(iso):
    return {'$date':iso}


def oid(s):
    return {'$oid':s}


class TestDemand(unittest.TestCase):
    def dataset(self):
        # Two hours, one specialty, three days (last is unresolved).
        manifest={'exportedAt':'2026-06-06T02:00:00Z'}
        specials=[{'_id':oid('sp'),'specialtyCode':'GENERAL'}]
        slots=[]
        for day in ('2026-06-01','2026-06-02','2026-06-03'):
            for hr in (8,9):
                slots.append({'startAt':date_obj(f'{day}T{hr-7:02}:00:00Z'),
                              'specialtyId':oid('sp')})
        apps=[
            {'_id':oid('a1'),'specialtyId':oid('sp'), 'mode':'IN_PERSON',
             'startAt':date_obj('2026-06-01T01:00:00Z'),
             'createdAt':date_obj('2026-05-30T02:00:00Z'),'status':'COMPLETED'},
            {'_id':oid('a2'),'specialtyId':oid('sp'), 'mode':'IN_PERSON',
             'startAt':date_obj('2026-06-02T01:00:00Z'),
             'createdAt':date_obj('2026-06-02T00:00:00Z'),'status':'COMPLETED'},
            {'_id':oid('a3'),'specialtyId':oid('sp'), 'mode':'IN_PERSON',
             'startAt':date_obj('2026-06-03T01:00:00Z'),
             'createdAt':date_obj('2026-06-01T00:00:00Z'),'status':'CONFIRMED'},
        ]
        visits=[{'appointmentId':oid('a1'),'reception':{'checkedInAt':date_obj('2026-06-01T00:50:00Z')}},
                {'appointmentId':oid('a2'),'reception':{'checkedInAt':date_obj('2026-06-02T00:52:00Z')}}]
        docs={'S2/appointment_slots.jsonl':slots,'S2/appointments.jsonl':apps,
              'S2/visits.jsonl':visits,'S2/specialties.jsonl':specials}
        return manifest,docs

    def test_future_not_labeled_zero(self):
        m,d=self.dataset()
        f=build_hourly_demand(m,d)
        self.assertEqual(len(f),4)
        self.assertEqual(sorted(f.service_date_local.unique().tolist()),['2026-06-01','2026-06-02'])

    def test_only_booking_known_asof(self):
        m,d=self.dataset()
        f=build_hourly_demand(m,d)
        t=f[(f.service_date_local=='2026-06-02')&(f.scheduled_hour_local==8)].iloc[0]
        self.assertEqual(t.known_bookings_asof,0) # booked on target morning after prior-day cutoff
        self.assertEqual(t[LABEL],1)

    def test_prior_history_no_current_day_leak(self):
        m,d=self.dataset()
        f=build_hourly_demand(m,d)
        first=f[(f.service_date_local=='2026-06-01')&(f.scheduled_hour_local==8)].iloc[0]
        second=f[(f.service_date_local=='2026-06-02')&(f.scheduled_hour_local==8)].iloc[0]
        self.assertEqual(first.historical_avg_last5,0)
        self.assertEqual(second.historical_avg_last5,1)
        self.assertEqual(second.last_observed_same_hour,1)

    def test_zero_rows_from_slots(self):
        m,d=self.dataset()
        f=build_hourly_demand(m,d)
        self.assertEqual((f[f.scheduled_hour_local==9][LABEL]==0).sum(),2)

    def test_split_respects_whole_days(self):
        days=pd.date_range('2026-06-01',periods=30,freq='D')
        rows=[]
        for day in days:
            for hr in range(8,14):
                ts=pd.Timestamp(day.date().isoformat()+' 18:00',tz='Asia/Ho_Chi_Minh')-pd.Timedelta(days=1)
                rows.append({'service_date_local':day.date().isoformat(),
                             'prediction_asof_utc':ts.tz_convert('UTC').isoformat(),
                             'specialty_code':'GENERAL','scheduled_hour_local':hr,'weekday_local':day.weekday(),
                             'known_bookings_asof':1,'historical_avg_last5':1.0,
                             'last_observed_same_hour':1.0,LABEL:1})
        f=pd.DataFrame(rows)
        parts,_=split_chronological(f)
        self.assertTrue(max(parts['train'].service_date_local)<min(parts['validation'].service_date_local))
        self.assertTrue(max(parts['validation'].service_date_local)<min(parts['test'].service_date_local))

    def test_invalid_target_rejected(self):
        m,d=self.dataset()
        f=build_hourly_demand(m,d)
        f.loc[0,LABEL]=-1
        with self.assertRaises(ValueError):validate_features(f)

    def test_scores_clip_negative_predictions(self):
        result=scores([0,1],[-1,1])
        self.assertEqual(result['maePatientsLowerBetter'],0.0)

if __name__=='__main__':unittest.main()
