/* Fictional sample team for local tests and the gallery thumbnail. No real data. */
(() => {
  const pad = n => String(n).padStart(2, "0");
  const day = n => { const t = new Date(); t.setDate(t.getDate() - n); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };
  const minsAgo = m => new Date(Date.now() - m * 60000).toISOString();
  const d1 = day(1), d2 = day(2);
  window.__PEOPLE__ = {
    u_me: { name: "Alex Morgan", color: "#e8590c" },
    u_priya: { name: "Priya Shah", color: "#0ca678" },
    u_dan: { name: "Dan Okafor", color: "#7048e8" },
    u_mei: { name: "Mei Lin", color: "#d6336c" }
  };
  const seed = { "config/team": { members: ["Alex", "Priya", "Dan", "Mei", "Omar", "Sofia", "Liam", "Grace"] } };
  const add = (date, seq, owner, product, task, timeline, status, remarks, hist) => {
    const history = (hist || []).map(([by, m, st, text]) => ({ by, at: minsAgo(m), status: st, text }));
    const last = history[history.length - 1];
    seed[`items/${date}-${pad(seq)}`] = {
      date, seq, owner, product, task, timeline, status, remarks, history, source: "manual",
      createdAt: `${date}T10:00:00Z`, updatedAt: last ? last.at : `${date}T10:00:00Z`, ...(last ? { updatedBy: last.by } : {})
    };
  };
  add(d1, 1, "Priya", "Billing API", "Ship the invoice PDF export to staging.", "Today", "Completed", "Deployed to staging; QA signed off.", [["u_priya", 3, "Completed", "Deployed to staging; QA signed off."]]);
  add(d1, 2, "Dan", "Mobile App", "Fix the login crash on Android 14.", "Tomorrow", "In Progress", "Root cause is the token refresh; patch in review.", [["u_dan", 12, "In Progress", "Root cause is the token refresh; patch in review."]]);
  add(d1, 3, "Mei", "Data Platform", "Backfill November events into the warehouse.", "End of week", "In Progress", "About 60% done; remaining partitions tonight.", [["u_mei", 41, "In Progress", "About 60% done; remaining partitions tonight."]]);
  add(d1, 4, "Omar", "Customer Portal", "Release the new onboarding flow behind a flag.", "Friday", "To Be Performed", "");
  add(d1, 5, "Sofia", "Security Review", "Close the two high findings from the pen test.", "Immediate", "Blocked", "Waiting on the vendor patch; escalated to their support lead.");
  add(d1, 6, "Liam", "Cloud Migration", "Move the reporting service to the new cluster.", "Next week", "Delayed", "Cutover moved after the load test failed.");
  add(d1, 7, "Grace", "Mobile App", "Prepare the release notes for version 4.2.", "Thursday", "", "");
  add(d1, 8, "Alex", "Billing API", "Confirm the pricing table changes with finance.", "Today", "In Progress", "Call booked with finance for 3 pm.", [["u_me", 65, "In Progress", "Call booked with finance for 3 pm."]]);
  add(d1, 9, "All team members", "General", "Log this week's effort in the timesheet tool.", "Friday", "", "");
  add(d1, 10, "Priya / Dan", "Customer Portal", "Pair on the session timeout bug.", "Today", "On Hold", "Paused until the auth patch lands.");
  add(d2, 1, "Omar", "Customer Portal", "Draft the onboarding copy for review.", "Today", "Completed", "Copy approved by product.");
  add(d2, 2, "Liam", "Cloud Migration", "Run the load test on the new cluster.", "Tomorrow", "In Progress", "First run hit the connection limit.");
  add(d2, 3, "Sofia", "Security Review", "Share the pen test report with the team.", "Immediate", "", "");
  add(d2, 4, "Grace / Mei", "Data Platform", "Agree the event schema for the mobile app.", "This week", "To Be Performed", "");
  seed[`meetings/${d1}`] = {
    date: d1, postedBy: "u_me", postedAt: minsAgo(180),
    mom: {
      summary: "Billing and data work are on track. Security is blocked on a vendor patch and the reporting cutover slips a week after a failed load test. The team agreed to hold the portal timeout fix until the auth patch lands.",
      attendees: ["Alex", "Priya", "Dan", "Mei", "Omar", "Sofia", "Liam", "Grace"],
      decisions: ["Ship invoice PDF export to production on Thursday.", "Reporting cutover moves to next Tuesday."],
      risks: ["Pen test findings stay open until the vendor patch arrives.", "Android login crash affects about 4% of sessions."],
      discussion: [
        { topic: "Billing API", notes: "PDF export passed QA; pricing changes need finance sign-off today." },
        { topic: "Mobile App", notes: "Crash traced to token refresh; release notes due Thursday." },
        { topic: "Cloud Migration", notes: "Load test failed on connection limits; retest after tuning." }
      ]
    }
  };
  window.__SEED__ = seed;
  window.__otherPeers = [
    { peer: "p_priya", by: "u_priya", presence: { view: "day", date: d1, editing: `${d1}-02` } },
    { peer: "p_dan", by: "u_dan", presence: { view: "mine", date: d1, editing: null } }
  ];
  window.__SAMPLE_REPLY__ = JSON.stringify({
    actionItems: [
      { owner: "Dan", product: "Mobile App", task: "Build and distribute release candidate 4.2.", timeline: "Today", status: "", remarks: "" },
      { owner: "Mei / Grace", product: "Data Platform", task: "Validate backfilled November totals against finance.", timeline: "Tomorrow", status: "", remarks: "" },
      { owner: "Priya", product: "Billing API", task: "Continue the pricing table rollout for enterprise plans.", timeline: "Ongoing", status: "In Progress", remarks: "Finance approved the new tiers." },
      { owner: "Omar", product: "Customer Portal", task: "Turn on the onboarding flag for 10% of new sign-ups.", timeline: "Friday", status: "", remarks: "" },
      { owner: "Sofia", product: "Security Review", task: "Re-run the pen test on the two patched findings.", timeline: "Thursday", status: "", remarks: "" },
      { owner: "All team members", product: "General", task: "Update this week's effort in the timesheet tool.", timeline: "End of this week", status: "", remarks: "" }
    ],
    mom: {
      summary: "Short scrum focused on the release. Mobile crash fix is merged and the warehouse backfill finished overnight.",
      attendees: ["Alex", "Priya", "Dan", "Mei"],
      discussion: [{ topic: "Mobile App", notes: "Fix merged; release candidate builds this afternoon." }],
      decisions: ["Cut release candidate 4.2 today."],
      risks: []
    },
    updates: [{ id: `${d2}-02`, status: "Completed", remark: "Liam: load test passed after raising the pool size." }]
  });
})();
