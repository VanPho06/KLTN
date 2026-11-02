const p = db.ai_schedule_proposals.findOne({
  _id: ObjectId("6ae6b33a94fb1bf521a8f518")
});

if (!p) throw new Error("Không tìm thấy Proposal");

const r = db.ai_schedule_requests.findOne({
  _id: ObjectId("6ae6b01594fb1bf521a8f517")
});

const s = db.appointment_slots.findOne({
  _id: ObjectId("9e40292c86a947e1422a60b1")
});

const ids = p.appointmentIds ?? [];

printjson({
  proposalStatus: p.status,
  requestStatus: r?.status,
  slotStatus: s?.status,
  reservedCount: s?.reservedCount,
  appointmentIds: ids.map(String),
  appointmentsCreated: db.appointments.countDocuments({
    _id: { $in: ids }
  }),
  bookingReceipts: db.appointment_booking_requests.countDocuments({
    appointmentId: { $in: ids }
  }),
  appliedEvents: db.ai_schedule_proposal_events.countDocuments({
    proposalId: p._id,
    action: "APPLIED"
  })
});