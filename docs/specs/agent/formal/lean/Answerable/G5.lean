-- AUTHORED-BY Claude Opus 5.6
import Answerable.Basic

/-!
# G-5. Recorded first

> The decision to act is in the record before the action happens. A change to an entry made before a
> witnessed point is detectable by anyone who holds the receipt and is shown the range.

The first sentence is about one run, and is stated with the run below. The second is about two
versions of a record. It needs no agent that follows any rule, so it holds against the agent's own
operator.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- The first sentence of G-5, for a whole run. A decision for this action and this gate run was written
before, and the record holds it when the action happens. -/
def G5First (_ : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ →
    (∃ t', (⟨t', .decide x⟩ : Entry D) ∈ h) ∧ x ∈ ledger h

theorem ledger_kept (k : RecordKept run) {h : Run D} (s : h <:+ run) {x : Act D}
    (m : x ∈ ledger h) : x ∈ ledger run := by
  obtain ⟨p, rfl⟩ := s
  induction p with
  | nil => exact m
  | cons e as ih =>
    have := ih fun t hm => k t (List.mem_cons_of_mem _ hm)
    obtain ⟨t, ev⟩ := e
    cases ev with
    | wipe => exact absurd (List.mem_cons_self ..) (k t)
    | decide y => exact List.mem_cons_of_mem _ this
    | _ => exact this

theorem g5_recorded_first
    (f : follows env R run = true) (rr : R.recordFirst = true)
    (a1 : Mediated run) : G5First env run := by
  intro h t x b o
  obtain rfl := a1 t x b o.mem
  have c := act_checked f o
  simp only [actOk, rr, req_true, Bool.and_eq_true] at c
  have m : x ∈ ledger h := by simpa using c.1.1
  exact ⟨mem_ledger m, m⟩

/-- The decision is still in the record at the end of the run. The text of G-5 doesn't say so. It is
what ASM-12 adds, and it is for runs that end before the period for which the entry is kept. -/
theorem g5_stays_recorded
    (f : follows env R run = true) (rr : R.recordFirst = true)
    (a1 : Mediated run) (a12 : RecordKept run) {h : Run D} {t : Time} {x : Act D} {b : Bool}
    (o : Occurs run h ⟨t, .act x b⟩) : x ∈ ledger run :=
  ledger_kept a12 o.suffix (g5_recorded_first f rr a1 h t x b o).2

/-- One decision stands for one action: no two actions share a gate run (CORE-C-1d). -/
def G5OneEach (_ : Env D) (run : Run D) : Prop :=
  ∀ h t x, Occurs run h ⟨t, .act x true⟩ →
    ∀ t' y, (⟨t', .act y true⟩ : Entry D) ∈ h → y.run ≠ x.run

/-- The text of G-5 doesn't say that each action has a decision of its own. It follows from
CORE-C-1d, and it needs ASM-8, which the row of G-5 doesn't list. -/
theorem g5_one_each
    (f : follows env R run = true) (rr : R.oneRun = true) (a8 : StateKept run) :
    G5OneEach env run := by
  intro h t x o t' y hy heq
  have c := act_checked f o
  simp only [actOk, rr, req_true, Bool.and_eq_true] at c
  have hm : (⟨t', .act y true⟩ : Entry D) ∈ mem h := (mem_mem_iff (a8.sub o.suffix)).2 ⟨hy, rfl⟩
  have : runUsed (mem h) x.run = true := List.any_eq_true.2 ⟨_, hm, by simp [heq]⟩
  simp [this] at c

/-! ## The second sentence -/

section Chain
variable {E H : Type}

/-- The digest of a record, oldest entry first: each entry is chained to the one before it. -/
def headOf (link : H → E → H) (start : H) (r : List E) : H := r.foldl link start

/-- Digests don't collide (ASM-14), and the start of the chain is not the digest of anything. -/
structure Collisionless (link : H → E → H) (start : H) : Prop where
  inj : ∀ a b x y, link a x = link b y → a = b ∧ x = y
  fresh : ∀ a x, link a x ≠ start

theorem headOf_concat (link : H → E → H) (s : H) (r : List E) (x : E) :
    headOf link s (r.concat x) = link (headOf link s r) x := by simp [headOf]

/-- Two records with one digest are one record. -/
theorem headOf_inj {link : H → E → H} {start : H} (c : Collisionless link start) :
    ∀ {r s : List E}, headOf link start r = headOf link start s → r = s := by
  suffices ∀ n (r s : List E), r.length = n → headOf link start r = headOf link start s → r = s from
    fun {r s} h => this _ r s rfl h
  intro n
  induction n with
  | zero =>
    intro r s hr h
    obtain rfl := List.length_eq_zero_iff.1 hr
    rcases List.eq_nil_or_concat s with rfl | ⟨s', x, rfl⟩
    · rfl
    · rw [headOf_concat] at h; exact absurd h.symm (c.fresh _ _)
  | succ n ih =>
    intro r s hr h
    rcases List.eq_nil_or_concat r with rfl | ⟨r', x, rfl⟩
    · cases hr
    rcases List.eq_nil_or_concat s with rfl | ⟨s', y, rfl⟩
    · rw [headOf_concat] at h; exact absurd h (c.fresh _ _)
    · rw [headOf_concat, headOf_concat] at h
      obtain ⟨h₁, rfl⟩ := c.inj _ _ _ _ h
      rw [ih r' s' (by simpa using hr) h₁]

/-- **G-5, second sentence, for a range that starts where the record starts.** `written` is the record up
to the witnessed point, and `receipt` a digest of it that the reader trusts. `shown` is what the reader
gets for that range. If the digest fits, nothing in it was changed, added or left out. -/
theorem g5_change_detected {link : H → E → H} {start : H} (c : Collisionless link start)
    (written shown : List E) (receipt : H) (honest : receipt = headOf link start written)
    (changed : shown ≠ written) : headOf link start shown ≠ receipt := by
  rintro h; exact changed (headOf_inj c (h.trans honest))

/-- The hypotheses can be met: a chain that keeps everything has no collisions. -/
theorem chain_not_vacuous :
    Collisionless (fun (a : List Nat) x => x :: a) [] ∧
    headOf (fun (a : List Nat) x => x :: a) [] [1, 2] ≠
      headOf (fun (a : List Nat) x => x :: a) [] [1, 3] :=
  ⟨⟨fun _ _ _ _ h => by simp_all, fun _ _ h => by simp at h⟩, by decide⟩

/-- Without ASM-14 it is false: under a digest that forgets the entry, a change doesn't show. -/
theorem chain_needs_digest : ∃ (link : Nat → Nat → Nat) (written shown : List Nat),
    shown ≠ written ∧ headOf link 0 shown = headOf link 0 written :=
  ⟨fun a _ => a + 1, [1, 2], [1, 3], by decide, by decide⟩

/-- Nor does it show without an honest witness: an operator who has a changed record witnessed
instead has a receipt that fits it. -/
theorem chain_needs_witness : ∃ (written shown : List Nat) (receipt : List Nat),
    shown ≠ written ∧ headOf (fun a x => x :: a) [] shown = receipt :=
  ⟨[1, 2], [1, 3], [3, 1], by decide, by decide⟩

end Chain
end Answerable
