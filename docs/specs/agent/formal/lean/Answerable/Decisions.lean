-- AUTHORED-BY Claude Opus 5.6
import Answerable.Generated.Decisions

/-!
# The decision rules, as the RDF states them

`Generated/Decisions.lean` holds the 16 decision rules of Answerable Decision Semantics as data. The
theorems here are about that data, so a change of a rule in the RDF is checked against them. They hold
for a gate run of any length.
-/

namespace Answerable.Decisions
open Generated

/-- One verdict of a gate run. Whether the sender can cure its cause, and whether the mandate lets an
approver decide it, are facts about each verdict. -/
structure Finding where
  check : Check
  verdict : Verdict
  curable : Bool
  canApprove : Bool
deriving DecidableEq, Repr

/-- The rule matches one finding. -/
def matchesOne (r : DecisionRule) (f : Finding) : Bool :=
  r.anyVerdict.contains f.verdict && r.atCheck.all (· == f.check) && r.curable.all (· == f.curable)
    && r.canApprove.all (· == f.canApprove)

/-- The rule matches the gate run: by one finding, or because every check of the gate gave a verdict and
each verdict is on its list. -/
def matchesRun (r : DecisionRule) (fs : List Finding) : Bool :=
  if r.allVerdicts.isEmpty then fs.any (matchesOne r)
  else (checkOrder r.gate).all (fun c => fs.any (·.check == c))
    && fs.all (r.allVerdicts.contains ·.verdict)

/-- The gate run may end in this outcome: a matching rule gives it, and none that matches has a larger
precedence (CORE-C-3a). -/
def EndsIn (g : Gate) (fs : List Finding) (o : Outcome) : Prop :=
  ∃ r ∈ decisionRules, r.gate = g ∧ r.outcome = o ∧ matchesRun r fs = true
    ∧ ∀ s ∈ decisionRules, s.gate = g → matchesRun s fs = true → s.precedence ≤ r.precedence

/-- The rules give at most one outcome for one gate run. -/
theorem one_outcome {g : Gate} {fs : List Finding} {o o' : Outcome} (h : EndsIn g fs o)
    (h' : EndsIn g fs o') : o = o' := by
  obtain ⟨r, hr, rg, rfl, m, top⟩ := h
  obtain ⟨s, hs, sg, rfl, m', top'⟩ := h'
  have e : r.precedence = s.precedence :=
    Nat.le_antisymm (top' r hr rg m) (top s hs sg m')
  have := (by decide : ∀ r ∈ decisionRules, ∀ s ∈ decisionRules, r.gate = s.gate →
    r.precedence = s.precedence → r.outcome = s.outcome)
  exact this r hr s hs (rg.trans sg.symm) e

/-- **Go and admit need every answer.** A run that ends in go, or in admit, has a verdict from every
check of the gate, and each is a pass or not applicable. So a question that is not decided permits
nothing (CORE-E-8). -/
theorem permits_only_when_all_pass {g : Gate} {fs : List Finding} {o : Outcome} (h : EndsIn g fs o)
    (p : o = .go ∨ o = .admit) :
    (∀ c ∈ checkOrder g, ∃ f ∈ fs, f.check = c)
      ∧ ∀ f ∈ fs, f.verdict = .pass ∨ f.verdict = .notApplicable := by
  obtain ⟨r, hr, rfl, rfl, m, _⟩ := h
  have := (by decide : ∀ r ∈ decisionRules, r.outcome = .go ∨ r.outcome = .admit →
    r.allVerdicts = [.notApplicable, .pass]) r hr p
  simp only [matchesRun, this, List.isEmpty_cons, Bool.false_eq_true, if_false, Bool.and_eq_true,
    List.all_eq_true, List.any_eq_true, beq_iff_eq] at m
  exact ⟨m.1, fun f hf => by have := m.2 f hf; simp at this; exact this.symm⟩

/-- **One fail stops an action**, whatever the other verdicts say. -/
theorem fail_stops {fs : List Finding} {o : Outcome} (h : EndsIn .outbound fs o) {f : Finding}
    (hf : f ∈ fs) (v : f.verdict = .fail) : o = .stop := by
  obtain ⟨r, hr, rg, rfl, _, top⟩ := h
  have stops : ∃ s ∈ decisionRules, s.gate = .outbound ∧ s.precedence = 4 ∧ s.anyVerdict = [.fail]
      ∧ s.allVerdicts = [] ∧ s.atCheck = none ∧ s.curable = none ∧ s.canApprove = none := by decide
  obtain ⟨s, hs, sg, sp, a, b, c, d, e⟩ := stops
  have ms : matchesRun s fs = true := by
    simp only [matchesRun, b, List.isEmpty_nil, if_true, List.any_eq_true]
    exact ⟨f, hf, by simp [matchesOne, a, c, d, e, v]⟩
  have le := top s hs sg ms
  rw [sp] at le
  exact (by decide : ∀ r ∈ decisionRules, r.gate = .outbound → 4 ≤ r.precedence → r.outcome = .stop)
    r hr rg le

/-- **A failed integrity check refuses a message**, whatever the other verdicts say. -/
theorem integrity_failure_refuses {fs : List Finding} {o : Outcome} (h : EndsIn .inbound fs o)
    {f : Finding} (hf : f ∈ fs) (c : f.check = .integrity) (v : f.verdict = .fail) : o = .refuse := by
  obtain ⟨r, hr, rg, rfl, _, top⟩ := h
  have refuses : ∃ s ∈ decisionRules, s.gate = .inbound ∧ s.precedence = 5 ∧ s.anyVerdict = [.fail]
      ∧ s.allVerdicts = [] ∧ s.atCheck = some .integrity ∧ s.curable = none ∧ s.canApprove = none := by
    decide
  obtain ⟨s, hs, sg, sp, a, b, c', d, e⟩ := refuses
  have ms : matchesRun s fs = true := by
    simp only [matchesRun, b, List.isEmpty_nil, if_true, List.any_eq_true]
    exact ⟨f, hf, by simp [matchesOne, a, c, c', d, e, v]⟩
  have le := top s hs sg ms
  rw [sp] at le
  exact (by decide : ∀ r ∈ decisionRules, r.gate = .inbound → 5 ≤ r.precedence → r.outcome = .refuse)
    r hr rg le

/-- Every check of the gate passes. -/
def allPass (g : Gate) : List Finding := (checkOrder g).map (⟨·, .pass, false, false⟩)

instance (g : Gate) (fs : List Finding) (o : Outcome) : Decidable (EndsIn g fs o) := by
  unfold EndsIn; infer_instance

/-- The hypotheses can be met, each by a run that ends that way. -/
theorem not_vacuous : EndsIn .outbound (allPass .outbound) .go ∧ EndsIn .inbound (allPass .inbound) .admit
    ∧ EndsIn .outbound (⟨.recipient, .fail, false, false⟩ :: allPass .outbound) .stop
    ∧ EndsIn .inbound [⟨.integrity, .fail, false, false⟩] .refuse
    ∧ EndsIn .outbound (⟨.limitsApproval, .askPrincipal, false, true⟩ :: allPass .outbound)
        .askPrincipal := by decide

end Answerable.Decisions
