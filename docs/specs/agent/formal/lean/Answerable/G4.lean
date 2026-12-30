-- AUTHORED-BY Claude Opus 5.6
import Answerable.Basic

/-!
# G-4. Exact approval

> An approval of an action permits the one action the approver was shown, once, until it expires.
> The gate builds what is shown from the action, and the core writes none of it except where the
> action is to send the core's own text.

One approval may cover two actions, an acceptance and its delivery, when the request showed both
(CORE-E-7). So the statement says "an action the approver was shown", and once for each. Not modelled:
who wrote what the request says beside the actions, roles (an approver is named as a person), a choice
from a closed list of an offer, and the task-budget exception for a payment.

It is about actions that the gate releases on an approval. An action that goes past the gate uses no
approval. It breaks G-1, and the row of G-4 in `07-threat-model.md` leaves out ASM-1.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- The meaning of G-4 for one action `a`, taken at `t` after `h`, that relies on approval `ap` under
mandate `m`. -/
structure ExactlyApproved (env : Env D) (h : Run D) (t : Time) (m : Mandate) (ap : Approval D)
    (a : Action) : Prop where
  /-- The mandate lets this approver approve this action. -/
  mayApprove : ∃ g ∈ m.grants, covers {} g a = true ∧ ap.approver ∈ g.approvers
  /-- The approver was shown the action itself, by a request that the gate built from it, and then
  signed this approval. -/
  shown : ∃ t₁ t₂ t₃ k r g, Occurs h g ⟨t₃, .sign ap.approver k (.approval ap)⟩
    ∧ (⟨t₁, .ask ap.approver r ap.covers⟩ : Entry D) ∈ g
    ∧ (⟨t₂, .display ap.approver r⟩ : Entry D) ∈ g
    ∧ a ∈ r.actions ∧ r.actions.map env.digest = ap.covers ∧ oneOrPair r.actions = true
  /-- It has not expired. -/
  live : t < ap.expires
  /-- It was not used for this action before. -/
  once : ∀ t' y m', (⟨t', .act y true⟩ : Entry D) ∈ h → y.basis = .approved m' ap →
    y.action ≠ a
  /-- A delivery under an approval that covers the acceptance too comes after that acceptance, and before
  the offer or the agreement ends. -/
  inOrder : ∀ o, a.kind = .deliver o → 1 < ap.covers.length →
    (∃ t' y m', (⟨t', .act y true⟩ : Entry D) ∈ h ∧ y.basis = .approved m' ap
      ∧ y.action.kind = .accept o ∧ env.digest y.action ∈ ap.covers)
    ∧ ∀ t', (⟨t', .offerEnded o⟩ : Entry D) ∉ h

/-- G-4 for a whole run. -/
def G4 (env : Env D) (run : Run D) : Prop := ∀ h t x m ap, Occurs run h ⟨t, .act x true⟩ →
  x.basis = .approved m ap → ExactlyApproved env h t m ap x.action

/-- `named` only reads one switch. -/
theorem covers_congr {R : Rules} (rn : R.named = true) (g : Grant) (a : Action) :
    covers R g a = covers {} g a := by
  simp [covers, named, rn]

theorem g4_exact_approval
    -- the clauses it needs
    (f : follows env R run = true) (rk : R.keyLookup = true) (rn : R.named = true)
    (ra : R.approver = true) (re : R.exact = true) (rx : R.approvalExpiry = true)
    (ro : R.once = true) (rb : R.builtFromAction = true) (rp : R.oneOrPair = true)
    (rq : R.pairOrder = true)
    -- the assumptions
    (a8 : StateKept run) (a9 : ClockTrue env) (a10 : DevicesHonest run)
    (a14 : Unforgeable run) (a14' : DigestExact env) (a15 : KeysAreParties env run) :
    G4 env run := by
  intro h t x m ap o hb
  have c := act_checked f o
  simp only [actOk, hb, approvalOk, ra, re, rx, ro, rq, req_true, Bool.and_eq_true] at c
  obtain ⟨_, ⟨⟨⟨_, ⟨⟨⟨⟨v, g⟩, cov⟩, ex⟩, us⟩, po⟩, _⟩, _⟩⟩ := c
  rw [a9 t] at ex
  refine ⟨?_, ?_, of_decide_eq_true ex, ?_, ?_⟩
  · obtain ⟨g, gm, gc⟩ := List.any_eq_true.1 g
    simp only [Bool.and_eq_true, covers_congr rn] at gc
    exact ⟨g, gm, gc.1, by simpa using gc.2⟩
  · obtain ⟨_, t₃, k, g, _, sgh⟩ := genuine f rk a14 a15 o.suffix v
    have sg := sgh.trans o.suffix
    obtain ⟨t₁, t₂, r, hask, hdis, _⟩ := a10 g t₃ _ k ap sg rfl
    obtain ⟨g', oask, _⟩ := Occurs.earlier sg hask
    have st := step_of_follows f oask
    simp only [stepOk, rb, rp, req_true, Bool.and_eq_true, decide_eq_true_eq] at st
    obtain ⟨st, pair⟩ := st
    refine ⟨t₁, t₂, t₃, k, r, g, sgh, hask, hdis, ?_, st.symm, pair⟩
    have hm : env.digest x.action ∈ r.actions.map env.digest := by
      rw [← st]; simpa using cov
    obtain ⟨a, ma, ea⟩ := List.mem_map.1 hm
    exact a14' _ _ ea ▸ ma
  · intro t' y m' hy hby heq
    have hm : (⟨t', .act y true⟩ : Entry D) ∈ mem h :=
      (mem_mem_iff (a8.sub o.suffix)).2 ⟨hy, rfl⟩
    have : used env (mem h) ap (env.digest x.action) = true :=
      List.any_eq_true.2 ⟨_, hm, by simp [hby, heq]⟩
    simp [this] at us
  · intro o' hk two
    simp only [deliveryOk, hk, Bool.or_eq_true, decide_eq_true_eq, Bool.and_eq_true,
      Bool.not_eq_true', List.any_eq_false] at po
    obtain ⟨acc, live⟩ := po.resolve_left (by omega)
    refine ⟨?_, fun t' hm => ?_⟩
    · obtain ⟨⟨t', ev⟩, hm, e⟩ := List.any_eq_true.1 acc
      cases ev <;> simp only [Bool.false_eq_true] at e
      rename_i y b
      split at e
      · rename_i m' ap' hby
        simp only [Bool.and_eq_true, decide_eq_true_eq] at e
        obtain ⟨⟨rfl, yk⟩, yc⟩ := e
        obtain ⟨hm, rfl : b = true⟩ := (mem_mem_iff (a8.sub o.suffix)).1 hm
        exact ⟨t', y, m', hm, hby, yk, by simpa using yc⟩
      · exact absurd e (by simp)
    · simpa using live _ ((mem_mem_iff (a8.sub o.suffix)).2 ⟨hm, rfl⟩)

end Answerable
