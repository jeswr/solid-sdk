-- AUTHORED-BY Claude Opus 5.6
import Answerable.G5
import Answerable.G1Needs

/-! # G-5, first sentence: a run that meets it, and why each rule and assumption is needed -/

namespace Answerable.G5Needs
open G4Needs (goes)
open G1Needs (outright byMandate good unshare)

theorem not_vacuous : follows world {} good = true ∧ AllBut [] world good
    ∧ ∃ h t, Occurs good h ⟨t, .act unshare true⟩ :=
  ⟨G1Needs.not_vacuous.1, G1Needs.not_vacuous.2.1, G1Needs.not_vacuous.2.2.1⟩

theorem breaks {R : Rules} {but : List Asm} (env : Env Action) (es : List (Event Action))
    (t : Time) (x : Act Action) (b : Bool) (h : Run Action) (o : Occurs (runOf es) h ⟨t, .act x b⟩)
    (f : follows env R (runOf es) = true) (a : AllBut but env (runOf es))
    (n : x ∉ ledger h) : Breaks G5First R but :=
  ⟨env, _, f, a, fun g => n (g h t x b o).2⟩

/-- The record can't be written, and the action goes out all the same. -/
theorem needs_recordFirst : Breaks G5First { recordFirst := false } [] :=
  breaks world (given outright ++ [.act (byMandate 1) true]) 2 (byMandate 1) true
    (runOf (given outright)) (mem_hist.2 (by decide)) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
theorem needs_mediated : Breaks G5First {} [.mediated] :=
  breaks world [.act (byMandate 1) false] 0 (byMandate 1) false _ (List.suffix_refl _) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
/-- ASM-12 is needed for the decision to stay: the record store loses the entry afterwards. -/
theorem stays_needs_recordKept : ∃ env run, follows env {} run = true ∧ AllBut [.recordKept] env run
    ∧ ∃ h t, Occurs run h ⟨t, .act (byMandate 1) true⟩ ∧ byMandate 1 ∉ ledger run :=
  ⟨world, runOf (given outright ++ goes (byMandate 1) ++ [.wipe]), by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    runOf (given outright ++ [.decide (byMandate 1)]), 3, mem_hist.2 (by decide), by decide⟩

/-- ASM-8 is needed for "one decision, one action": a restored backup has forgotten the first one, and
the entry in the record is used again. -/
theorem one_each_needs_stateKept : Breaks G5OneEach {} [.stateKept] :=
  ⟨world, runOf (given outright ++ goes (byMandate 1) ++ [.restore 1, .act (byMandate 1) true]),
    by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    fun g => g (runOf (given outright ++ goes (byMandate 1) ++ [.restore 1])) 5 (byMandate 1)
      (mem_hist.2 (by decide)) 3 (byMandate 1) (by decide) rfl⟩
theorem one_each_needs_oneRun : Breaks G5OneEach { oneRun := false } [] :=
  ⟨world, runOf (given outright ++ goes (byMandate 1) ++ [.act (byMandate 1) true]), by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    fun g => g (runOf (given outright ++ goes (byMandate 1))) 4 (byMandate 1)
      (mem_hist.2 (by decide)) 3 (byMandate 1) (by decide) rfl⟩

end Answerable.G5Needs
