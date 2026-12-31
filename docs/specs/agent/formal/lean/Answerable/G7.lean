-- AUTHORED-BY Claude Opus 5.6
import Answerable.G1

/-!
# G-7. Stop and withdrawal

> After a stop reaches the gate, no action goes out, except that the agent may still end access it
> gave itself. That only takes access away, and no other party can cause it by asking. Once a checker has
> verified a withdrawal, it refuses at once. Before that, an action with lasting effect whose decision
> begins or resumes after the withdrawal fails at the agent's own gate and at any receiver, where the
> authority profile asks for a fresh status and the answer reports the withdrawal (ASM-16).

The sentence on a verified withdrawal has no result of its own. In G-1, the mandate that is found in force
has no accepted status event recording its withdrawal, but it need not be the one the gate noted as the
basis of the action.

A stop reaches the gate when the gate verifies it. A mandate is withdrawn when somebody signs the
withdrawal with a key that may, the status key or the key that the mandate verifies with, whether or
not it has arrived anywhere. "After" is measured where AU-7a measures it, at the proposal, or at the
moment when a decision that was on hold was taken up again. Events with the same time count as "no
later".
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- The first half of G-7, for a whole run. After a verified stop, every release meets `EndsOwnAccess`. -/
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

/-- **A fresh status answer sees the withdrawal.** This is a time inequality under the stated hypotheses:
when the time that an in-force answer states is no earlier than `began`, then `began` is no later than the
withdrawal. It doesn't model the gate of a receiver. -/
theorem fresh_answer_sees_withdrawal (ord : Ordered run) (a14 : Unforgeable run)
    (st : StatusHonest run) {g : Run D} {t tw began made exp : Time} {k kw : Key} {m : Mandate}
    {qw : Party} (o : Occurs run g ⟨t, .status m k (.inForce m made exp)⟩) (sk : StatusKeyOf g m k)
    (fresh : began ≤ made) (skw : StatusKeyOf run m kw)
    (w : (⟨tw, .sign qw kw (.withdraw m)⟩ : Entry D) ∈ run) : began ≤ tw := by
  obtain ⟨t', q, sg⟩ := a14 g t k _ (.inr ⟨m, o⟩)
  obtain ⟨g', o', _⟩ := o.earlier sg
  obtain ⟨hm, nw⟩ := st g' t' m k made exp g t o sk q o'
  rcases before_or_later ord o' w with hw | hw
  · exact absurd hw (nw tw qw kw skw)
  · exact Nat.le_trans fresh (Nat.le_trans hm hw)

/-- The last sentence of G-7 at the agent's own gate, for a whole run. Take a release marked as having
lasting effect, based on a mandate or an approval under it, with a signature over a withdrawal of that
mandate before it, by a key that may. Before that release there is a proposal of the same action with the
release's modeled decision ID, and every proposal before the release with that ID is timestamped no later
than the withdrawal. Equal timestamps are allowed. -/
def G7Withdrawn (_ : Env D) (run : Run D) : Prop :=
  ∀ h t x b m tw qw kw, Occurs run h ⟨t, .act x b⟩ → x.basis.under = some m →
    x.action.lasting = true → StatusKeyOf h m kw → (⟨tw, .sign qw kw (.withdraw m)⟩ : Entry D) ∈ h →
      (∃ tb, (⟨tb, .propose x.run x.action⟩ : Entry D) ∈ h)
        ∧ ∀ tb a, (⟨tb, .propose x.run a⟩ : Entry D) ∈ h → tb ≤ tw

theorem fresh_status {M : Run D} {m : Mandate} {r : Nat} {a : Action} {now : Time}
    (c₀ : freshStatus env M m r a now = true) :
    (∃ tb, (⟨tb, .propose r a⟩ : Entry D) ∈ M) ∧ ∃ t k made exp,
      (⟨t, .status m k (.inForce m made exp)⟩ : Entry D) ∈ M
        ∧ ∀ tb a', (⟨tb, .propose r a'⟩ : Entry D) ∈ M → env.clock tb ≤ made := by
  simp only [freshStatus, Bool.and_eq_true] at c₀
  obtain ⟨p, c₀⟩ := c₀
  refine ⟨?_, ?_⟩
  · obtain ⟨⟨tb, ev⟩, hb, c⟩ := List.any_eq_true.1 p
    cases ev <;> simp only [Bool.false_eq_true] at c
    simp only [Bool.and_eq_true, decide_eq_true_eq] at c
    obtain ⟨rfl, rfl⟩ := c
    exact ⟨tb, hb⟩
  obtain ⟨⟨t, ev⟩, hm, c⟩ := List.any_eq_true.1 c₀
  split at c
  · rename_i m' k i made exp hev
    cases hev
    simp only [Bool.and_eq_true, decide_eq_true_eq] at c
    obtain ⟨⟨⟨⟨rfl, rfl⟩, _⟩, _⟩, c₁⟩ := c
    exact ⟨t, k, made, exp, hm, fun tb a' hb => by simpa using List.all_eq_true.1 c₁ _ hb⟩
  · exact absurd c (by simp)

theorem g7_withdrawal
    (f : follows env R run = true) (rf : R.statusFresh = true) (rs : R.statusKey = true)
    (ord : Ordered run) (a1 : Mediated run) (a8 : StateKept run) (a9 : ClockTrue env)
    (a14 : Unforgeable run) (st : StatusHonest run) : G7Withdrawn env run := by
  intro h t x b m tw qw kw o hb hl skw hw
  obtain rfl := a1 t x b o.mem
  have c := act_checked f o
  simp only [actOk, Bool.and_eq_true] at c
  replace c := c.2
  have key : mandateOk env R (mem h) (env.clock t) m x.run x.action = true := by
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
  obtain ⟨⟨tb, hp⟩, ts, k, made, exp, hs, fr⟩ := fresh_status key.1.2
  obtain ⟨g, og, _, _⟩ := o.earlier (mem_subset hs)
  have sk := step_of_follows f og
  simp only [stepOk, rs, req_true] at sk
  have sk := (statusKeyOk_iff.1 sk).mono fun _ => mem_subset
  refine ⟨⟨tb, mem_subset hp⟩, fun tb a hp => ?_⟩
  have := fr tb a ((mem_mem_iff (a8.sub o.suffix)).2 ⟨hp, rfl⟩)
  rw [a9 tb] at this
  exact fresh_answer_sees_withdrawal ord a14 st og sk this
    (skw.mono fun _ => o.sub) (o.sub hw)

end Answerable
