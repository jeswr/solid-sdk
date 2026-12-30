-- AUTHORED-BY Claude Opus 5.6
import Answerable.G1

/-!
# G-7. Stop and withdrawal

> After a stop reaches the gate, no action goes out, except that the agent may still end access it
> gave itself. That only takes access away, and no other party can cause it by asking. After a
> mandate is withdrawn, an action with lasting effect fails at the agent's own gate and at any
> receiver that checks a fresh status.

A stop reaches the gate when the gate verifies it. A mandate is withdrawn when the principal signs the
withdrawal, whether or not it has arrived anywhere. "After" is measured where AU-7a measures it, at the
proposal. The model finds some proposal of an equal action no later than the withdrawal. It doesn't show
that this proposal belongs to the decision that released the action.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- The first half of G-7, for a whole run. `EndsOwnAccess` says why the access ends, and none of its
three reasons is a message from another party. -/
def G7Stop (env : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ →
    (∃ t' k, (⟨t', .verify env.principal k .stop⟩ : Entry D) ∈ h) → EndsOwnAccess env h t x.action

theorem g7_stop
    (f : follows env R run = true) (rk : R.keyLookup = true) (rs : R.stop = true)
    (re : R.endAccess = true)
    (a1 : Mediated run) (a8 : StateKept run) (a9 : ClockTrue env)
    (a14 : Unforgeable run) (a15 : KeysAreParties env run) : G7Stop env run := by
  rintro h t x b o ⟨t', k, hs⟩
  obtain rfl := a1 t x b o.mem
  have c := act_checked f o
  have stopped : verified (mem h) env.principal .stop = true :=
    verified_iff.2 ⟨t', k, (mem_mem_iff (a8.sub o.suffix)).2 ⟨hs, rfl⟩⟩
  simp only [actOk, Bool.and_eq_true] at c
  replace c := c.2
  cases hb : x.basis with
  | endAccess =>
    simp only [hb, re, req_true] at c
    exact ends_own f rk a9 a14 a15 o.suffix a1 c
  | _ => simp [hb, rs, stopped] at c

/-- Two events of a run: one lies in the past of the other, or it isn't earlier in time. -/
theorem before_or_later (ord : Ordered run) {g : Run D} {e x : Entry D} (o : Occurs run g e)
    (hx : x ∈ run) : x ∈ g ∨ e.time ≤ x.time := by
  obtain ⟨p, rfl⟩ := o
  rcases List.mem_append.1 hx with hp | hp
  · exact .inr ((List.pairwise_append.1 ord).2.2 x hp e (List.mem_cons_self ..))
  · rcases List.mem_cons.1 hp with rfl | hp
    · exact .inr (Nat.le_refl _)
    · exact .inl hp

/-- **A fresh status answer sees the withdrawal.** Whoever checks, a gate or a receiver: when the
answer that says "in force" was made at or after the check began, the check began no later than the
withdrawal. -/
theorem fresh_answer_sees_withdrawal (ord : Ordered run) (a14 : Unforgeable run)
    (st : StatusHonest run) {g : Run D} {t tw began made exp : Time} {k kw : Key} {m : Mandate}
    (o : Occurs run g ⟨t, .status m k (.inForce m.id made exp)⟩) (fresh : began ≤ made)
    (w : (⟨tw, .sign m.principal kw (.withdraw m.id)⟩ : Entry D) ∈ run) : began ≤ tw := by
  obtain ⟨t', q, sg⟩ := a14 g t k _ (.inr ⟨m, o⟩)
  obtain ⟨g', o', _⟩ := o.earlier sg
  obtain ⟨hm, nw⟩ := st g' t' m k made exp g t o q o'
  rcases before_or_later ord o' w with hw | hw
  · exact absurd hw (nw tw kw)
  · exact Nat.le_trans fresh (Nat.le_trans hm hw)

/-- The second half of G-7 at the agent's own gate, for a whole run: when an action with lasting
effect goes out under a mandate that the principal has withdrawn, the decision about it began no
later than the withdrawal. -/
def G7Withdrawn (_ : Env D) (run : Run D) : Prop :=
  ∀ h t x b m tw kw, Occurs run h ⟨t, .act x b⟩ → x.basis.under = some m → x.action.lasting = true →
    (⟨tw, .sign m.principal kw (.withdraw m.id)⟩ : Entry D) ∈ h →
      ∃ tb, (⟨tb, .propose x.action⟩ : Entry D) ∈ h ∧ tb ≤ tw

theorem fresh_status {M : Run D} {m : Mandate} {a : Action} {now : Time}
    (c₀ : freshStatus env M m a now = true) : ∃ t k made exp tb,
      (⟨t, .status m k (.inForce m.id made exp)⟩ : Entry D) ∈ M
        ∧ (⟨tb, .propose a⟩ : Entry D) ∈ M ∧ env.clock tb ≤ made := by
  obtain ⟨⟨t, ev⟩, hm, c⟩ := List.any_eq_true.1 c₀
  split at c
  · rename_i m' k i made exp hev
    cases hev
    simp only [Bool.and_eq_true, decide_eq_true_eq] at c
    obtain ⟨⟨⟨⟨rfl, rfl⟩, _⟩, _⟩, c₁⟩ := c
    obtain ⟨⟨tb, ev⟩, hb, c⟩ := List.any_eq_true.1 c₁
    split at c
    · rename_i a' hev
      cases hev
      simp only [Bool.and_eq_true, decide_eq_true_eq] at c
      obtain ⟨rfl, c⟩ := c
      exact ⟨t, k, made, exp, tb, hm, hb, c⟩
    · exact absurd c (by simp)
  · exact absurd c (by simp)

theorem g7_withdrawal
    (f : follows env R run = true) (rf : R.statusFresh = true)
    (ord : Ordered run) (a1 : Mediated run) (a9 : ClockTrue env) (a14 : Unforgeable run)
    (st : StatusHonest run) : G7Withdrawn env run := by
  intro h t x b m tw kw o hb hl hw
  obtain rfl := a1 t x b o.mem
  have c := act_checked f o
  simp only [actOk, Bool.and_eq_true] at c
  replace c := c.2
  have key : mandateOk env R (mem h) (env.clock t) m x.action = true := by
    cases hx : x.basis with
    | mandate m' =>
      obtain rfl : m' = m := by simpa [hx, Basis.under] using hb
      simp only [hx, Bool.and_eq_true] at c
      exact c.1.1.1.1.2
    | approved m' ap =>
      obtain rfl : m' = m := by simpa [hx, Basis.under] using hb
      simp only [hx, Bool.and_eq_true] at c
      exact c.1.1.1.2
    | _ => simp [hx, Basis.under] at hb
  simp only [mandateOk, rf, hl, req_true, Bool.not_true, Bool.false_or, Bool.and_eq_true] at key
  obtain ⟨ts, k, made, exp, tb, hs, hp, fr⟩ := fresh_status key.1.2
  rw [a9 tb] at fr
  obtain ⟨g, og, _, _⟩ := o.earlier (mem_subset hs)
  exact ⟨tb, mem_subset hp, fresh_answer_sees_withdrawal ord a14 st og fr (o.sub hw)⟩

end Answerable
