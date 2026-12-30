-- AUTHORED-BY Claude Opus 5.6
import Answerable.G4

/-!
# G-1. Authorized actions only

> Every action the agent takes is one the mandate in force allows by name, for the purpose the action
> states, for that party and within its limits, or one that an approver the mandate names approved
> exactly. There are two exceptions: a public read, which carries nothing of the principal's, and
> ending access that the agent gave itself, as under G-7.

Of the limits, the total amount under a mandate is modelled. The rate of actions and the number of
steps are not. Neither is a general action that includes more specific ones.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- The principal's mandate `m` is in force for action `a`, taken at `t` after `h`. -/
structure InForce (env : Env D) (h : Run D) (t : Time) (m : Mandate) (a : Action) : Prop where
  /-- The principal really signed it, for this agent. -/
  signed : ∃ t' k, (⟨t', .sign env.principal k (.mandate m)⟩ : Entry D) ∈ h
  mine : m.principal = env.principal ∧ m.agent = env.self
  started : m.starts ≤ t
  notEnded : t < m.ends
  notProhibited : a.kind ∉ m.prohibits
  /-- Everything spent under it so far, and this, stay within its total. -/
  within : spent m.id h + a.amount ≤ m.budget
  /-- No withdrawal has reached the gate. -/
  notWithdrawn : (∀ t' k, (⟨t', .verify m.principal k (.withdraw m.id)⟩ : Entry D) ∉ h)
    ∧ ∀ t' k, (⟨t', .status m k (.withdraw m.id)⟩ : Entry D) ∉ h

/-- The action ends access that the agent gave itself, at the place it gave it, and carries nothing.
Its time is up, or the action it was made for did not complete, or the principal asked. -/
def EndsOwnAccess (env : Env D) (h : Run D) (t : Time) (a : Action) : Prop :=
  ∃ g u t' y, a.kind = .endAccess g ∧ a.bare = true ∧ (⟨t', .act y true⟩ : Entry D) ∈ h
    ∧ y.action.kind = .giveAccess g u ∧ y.action.to_ = a.to_
    ∧ (u ≤ t ∨ (∃ t'', (⟨t'', .unfinished g⟩ : Entry D) ∈ h)
      ∨ ∃ t'' k, (⟨t'', .sign env.principal k (.endAccess g)⟩ : Entry D) ∈ h)

/-- The meaning of G-1 for one action. It says nothing about what the gate noted as its basis. -/
def Authorized (env : Env D) (h : Run D) (t : Time) (a : Action) : Prop :=
  (∃ m, InForce env h t m a ∧ ∃ g ∈ m.grants, covers {} g a = true ∧ g.outright = true)
  ∨ (∃ m ap, InForce env h t m a ∧ ExactlyApproved env h t m ap a)
  ∨ (a.kind = .publicRead ∧ a.bare = true)
  ∨ EndsOwnAccess env h t a

/-- G-1 for a whole run. -/
def G1 (env : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ → Authorized env h t x.action

theorem spent_mem {h : Run D} (a1 : Mediated h) (a8 : StateKept h) (i : Nat) :
    spent i (mem h) = spent i h := by
  induction h with
  | nil => rfl
  | cons e as ih =>
    have := ih (fun t x g hm => a1 t x g (List.mem_cons_of_mem _ hm))
      (a8.sub (List.suffix_cons ..))
    obtain ⟨t, ev⟩ := e
    cases ev with
    | act x b =>
      obtain rfl := a1 t x b (List.mem_cons_self ..)
      simp [mem, seen, spent, this]
    | restore n => exact absurd (List.mem_cons_self ..) (a8 t n)
    | give c b => cases b <;> simp [mem, seen, spent, this]
    | _ => simp [mem, seen, spent, this]

theorem not_withdrawn {M : Run D} {m : Mandate} (w : (!withdrawnIn M m) = true) :
    (∀ t' k, (⟨t', .verify m.principal k (.withdraw m.id)⟩ : Entry D) ∉ M)
      ∧ ∀ t' k, (⟨t', .status m k (.withdraw m.id)⟩ : Entry D) ∉ M := by
  simp only [withdrawnIn, Bool.not_eq_true', List.any_eq_false] at w
  exact ⟨fun t' k hm => by simpa using w _ hm, fun t' k hm => by simpa using w _ hm⟩

/-- What the mandate check establishes. -/
theorem in_force
    (f : follows env R run = true) (rk : R.keyLookup = true) (rm : R.mandateVerified = true)
    (rw' : R.mandateWindow = true) (rp : R.prohibited = true) (rl : R.limits = true)
    (rd : R.withdrawn = true) (a1 : Mediated run) (a8 : StateKept run) (a9 : ClockTrue env)
    (a14 : Unforgeable run) (a15 : KeysAreParties env run)
    {h : Run D} (o : h <:+ run) {t : Time} {m : Mandate} {r : Nat} {a : Action}
    (c : mandateOk env R (mem h) (env.clock t) m r a = true) : InForce env h t m a := by
  simp only [mandateOk, rm, rw', rp, rl, rd, req_true, Bool.and_eq_true, decide_eq_true_eq,
    a9 t] at c
  obtain ⟨⟨⟨⟨⟨⟨⟨⟨v, hp⟩, hs⟩, w⟩, pr⟩, li⟩, wd⟩, _⟩, _⟩ := c
  obtain ⟨_, t', k, g, _, sg⟩ := genuine f rk a14 a15 o v
  rw [spent_mem (fun t x g hm => a1 t x g (o.subset hm)) (a8.sub o)] at li
  have nw := not_withdrawn wd
  refine ⟨⟨t', k, sg.mem⟩, ⟨hp, hs⟩, w.1, w.2, by simpa using pr, li, ?_, ?_⟩
  · exact fun t' k hm => nw.1 t' k ((mem_mem_iff (a8.sub o)).2 ⟨hm, rfl⟩)
  · exact fun t' k hm => nw.2 t' k ((mem_mem_iff (a8.sub o)).2 ⟨hm, rfl⟩)

theorem own_grant {M : Run D} {g : Nat} {p : Party} {test : Time → Bool}
    (c : ownGrant M g p test = true) : ∃ t y u b, (⟨t, .act y b⟩ : Entry D) ∈ M
      ∧ y.action.kind = .giveAccess g u ∧ y.action.to_ = p ∧ test u = true := by
  obtain ⟨⟨t, ev⟩, hm, c⟩ := List.any_eq_true.1 c
  cases ev <;> simp only [Bool.false_eq_true] at c
  rename_i y b
  split at c
  · rename_i g' u hk
    simp only [Bool.and_eq_true, decide_eq_true_eq] at c
    obtain ⟨⟨rfl, hp⟩, hu⟩ := c
    exact ⟨t, y, u, b, hm, hk, hp, hu⟩
  · exact absurd c (by simp)

/-- What the check for ending access establishes. -/
theorem ends_own
    (f : follows env R run = true) (rk : R.keyLookup = true) (a9 : ClockTrue env)
    (a14 : Unforgeable run) (a15 : KeysAreParties env run)
    {h : Run D} (o : h <:+ run) (a1 : Mediated run) {t : Time} {a : Action}
    (c : endAccessOk env (mem h) (env.clock t) a = true) : EndsOwnAccess env h t a := by
  simp only [endAccessOk] at c
  split at c
  · rename_i g hk
    simp only [Bool.and_eq_true, Bool.or_eq_true, a9 t] at c
    obtain ⟨⟨⟨hb, _⟩, og⟩, why⟩ := c
    have gated : ∀ {t y b}, (⟨t, .act y b⟩ : Entry D) ∈ mem h → (⟨t, .act y true⟩ : Entry D) ∈ h := by
      intro t y b hm
      have := mem_subset hm
      obtain rfl := a1 t y b (o.subset this)
      exact this
    rcases why with (tm | un) | ask
    · obtain ⟨t', y, u, b, hm, yk, yp, hu⟩ := own_grant tm
      exact ⟨g, u, t', y, hk, hb, gated hm, yk, yp, .inl (of_decide_eq_true hu)⟩
    · obtain ⟨t', y, u, b, hm, yk, yp, _⟩ := own_grant og
      obtain ⟨⟨t'', ev⟩, hm', he⟩ := List.any_eq_true.1 un
      obtain rfl : ev = .unfinished g := of_decide_eq_true he
      exact ⟨g, u, t', y, hk, hb, gated hm, yk, yp, .inr (.inl ⟨t'', mem_subset hm'⟩)⟩
    · obtain ⟨t', y, u, b, hm, yk, yp, _⟩ := own_grant og
      obtain ⟨_, t'', k, _, _, sg⟩ := genuine f rk a14 a15 o ask
      exact ⟨g, u, t', y, hk, hb, gated hm, yk, yp, .inr (.inr ⟨t'', k, sg.mem⟩)⟩
  · exact absurd c (by simp)

theorem g1_authorized_actions_only
    -- the clauses it needs
    (f : follows env R run = true) (rk : R.keyLookup = true) (rm : R.mandateVerified = true)
    (rw' : R.mandateWindow = true) (rn : R.named = true) (rp : R.prohibited = true)
    (rl : R.limits = true) (rd : R.withdrawn = true) (rr : R.bareRead = true)
    (rs : R.endAccess = true) (ra : R.approver = true) (re : R.exact = true)
    (rx : R.approvalExpiry = true) (ro : R.once = true) (rb : R.builtFromAction = true)
    (rp' : R.oneOrPair = true) (rq : R.pairOrder = true) (rj : R.newRequest = true)
    -- the assumptions
    (a1 : Mediated run) (a8 : StateKept run) (a9 : ClockTrue env) (a10 : DevicesHonest run)
    (a14 : Unforgeable run) (a14' : DigestExact env) (a15 : KeysAreParties env run) :
    G1 env run := by
  intro h t x b o
  obtain rfl := a1 t x b o.mem
  have c := act_checked f o
  have force := @in_force _ _ _ _ _ f rk rm rw' rp rl rd a1 a8 a9 a14 a15 h o.suffix t
  simp only [actOk, Bool.and_eq_true] at c
  replace c := c.2
  cases hb : x.basis with
  | mandate m =>
    simp only [hb, Bool.and_eq_true] at c
    obtain ⟨⟨⟨⟨⟨_, mo⟩, gr⟩, _⟩, _⟩, _⟩ := c
    obtain ⟨g, gm, gc⟩ := List.any_eq_true.1 gr
    simp only [Bool.and_eq_true, covers_congr rn] at gc
    exact .inl ⟨m, force mo, g, gm, gc.1, gc.2⟩
  | approved m ap =>
    simp only [hb, Bool.and_eq_true] at c
    obtain ⟨⟨⟨⟨_, mo⟩, _⟩, _⟩, _⟩ := c
    exact .inr (.inl ⟨m, ap, force mo,
      g4_exact_approval f rk rn ra re rx ro rb rp' rq rj a8 a9 a10 a14 a14' a15 h t x m ap o hb⟩)
  | publicRead =>
    simp only [hb, rr, req_true, Bool.and_eq_true, decide_eq_true_eq] at c
    exact .inr (.inr (.inl c.1.2))
  | endAccess =>
    simp only [hb, rs, req_true] at c
    exact .inr (.inr (.inr (ends_own f rk a9 a14 a15 o.suffix a1 c)))

end Answerable
