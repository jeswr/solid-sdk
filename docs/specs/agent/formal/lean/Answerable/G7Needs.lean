-- AUTHORED-BY Claude Opus 5.6
import Answerable.G7
import Answerable.G1Needs

/-! # G-7: runs that meet it, and why each rule and assumption is needed -/

namespace Answerable.G7Needs
open G4Needs (goes)
open G1Needs (outright byMandate share unshare endsB endsB_complete)

def stops : List (Event Action) := [.sign 1 1 .stop, .verify 1 1 .stop]

/-! ## The stop -/

/-- After the stop, the agent ends the access it gave. -/
theorem stop_not_vacuous :
    let run := runOf (given outright ++ goes (byMandate 1 share) ++ stops
      ++ [.sign 1 1 (.endAccess 9), .verify 1 1 (.endAccess 9)] ++ goes unshare)
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .act unshare true⟩
        ∧ ∃ t' k, (⟨t', .verify world.principal k .stop⟩ : Entry Action) ∈ h :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 9, List.suffix_refl _, 5, 1, by decide⟩

theorem breaks_stop {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action)
    (b : Bool) (h : Run Action) (f : follows env R (⟨t, .act x b⟩ :: h) = true)
    (a : AllBut but env (⟨t, .act x b⟩ :: h)) (t' : Time) (k : Key)
    (s : (⟨t', .verify env.principal k .stop⟩ : Entry Action) ∈ h)
    (n : endsB env h t x.action = false) : Breaks G7Stop R but :=
  ⟨env, _, f, a, fun g => by
    simpa [n] using endsB_complete env h t x.action (g h t x b (List.suffix_refl _) ⟨t', k, s⟩)⟩

theorem stop_needs_stop : Breaks G7Stop { stop := false } [] :=
  breaks_stop world 5 (byMandate 1) true
    (runOf (given outright ++ stops ++ [.decide (byMandate 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    3 1 (by decide) (by decide)
/-- The agent ends access before its time because the other party asked. -/
theorem stop_needs_endAccess : Breaks G7Stop { endAccess := false } [] :=
  breaks_stop world 9 unshare true
    (runOf (given outright ++ goes (byMandate 1 share) ++ stops
      ++ [.sign 5 5 (.endAccess 9), .verify 5 5 (.endAccess 9), .decide unshare])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    5 1 (by decide) (by decide)
/-- A stranger asks in the principal's name. -/
theorem stop_needs_keyLookup : Breaks G7Stop { keyLookup := false } [] :=
  breaks_stop world 9 unshare true
    (runOf (given outright ++ goes (byMandate 1 share) ++ stops
      ++ [.sign 3 3 (.endAccess 9), .verify 1 3 (.endAccess 9), .decide unshare])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    5 1 (by decide) (by decide)
theorem stop_needs_mediated : Breaks G7Stop {} [.mediated] :=
  breaks_stop world 5 (byMandate 1) false (runOf stops) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    1 1 (by decide) (by decide)
/-- ASM-8. A restored backup has forgotten the stop. -/
theorem stop_needs_stateKept : Breaks G7Stop {} [.stateKept] :=
  breaks_stop world 6 (byMandate 1) true
    (runOf (given outright ++ stops ++ [.restore 1, .decide (byMandate 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    3 1 (by decide) (by decide)
/-- ASM-9. The clock runs ahead, so access ends before its time. -/
theorem stop_needs_clockTrue : Breaks G7Stop {} [.clockTrue] :=
  breaks_stop { world with clock := fun _ => 20 } 7 unshare true
    (runOf (given outright ++ goes (byMandate 1 share) ++ stops ++ [.decide unshare])) (by decide)
    (allBut_of_check (fun n => absurd (List.mem_singleton.2 rfl) n) (fun _ _ _ h => h) (by decide)
      (by decide)) 5 1 (by decide) (by decide)
theorem stop_needs_unforgeable : Breaks G7Stop {} [.unforgeable] :=
  breaks_stop world 8 unshare true
    (runOf (given outright ++ goes (byMandate 1 share) ++ stops
      ++ [.verify 1 1 (.endAccess 9), .decide unshare])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    5 1 (by decide) (by decide)
theorem stop_needs_keysAreParties : Breaks G7Stop {} [.keysAreParties] :=
  breaks_stop { world with gives := fun n k _ => decide (n = k) || decide (n = 1 ∧ k = 3) } 9 unshare
    true
    (runOf (given outright ++ goes (byMandate 1 share) ++ stops
      ++ [.sign 3 3 (.endAccess 9), .verify 1 3 (.endAccess 9), .decide unshare])) (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide))
    5 1 (by decide) (by decide)

/-! ## The withdrawal

Key 6 is the status key that the mandate names. Party 6 holds it. -/

/-- A payment with lasting effect. -/
def finalPay : Action := { pay with lasting := true }
def final (n : Nat) : Act Action := byMandate n finalPay
def answer (made exp : Time) : List (Event Action) :=
  [.sign 6 6 (.inForce outright made exp), .status outright 6 (.inForce outright made exp)]
def withdraws : Event Action := .sign 1 1 (.withdraw outright)

/-- A payment goes out on a fresh answer. The principal withdraws the mandate while it is under way,
which is the case that the statement leaves open. -/
theorem withdrawal_not_vacuous :
    let run := runOf (given outright ++ [.propose 1 finalPay] ++ answer 3 50 ++ [withdraws]
      ++ goes (final 1))
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .act (final 1) true⟩ ∧ (⟨5, withdraws⟩ : Entry Action) ∈ h :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 7, List.suffix_refl _, by decide⟩

theorem breaks_withdrawal {R : Rules} {but : List Asm} (env : Env Action) (t tw : Time)
    (x : Act Action) (b : Bool) (h : Run Action) (f : follows env R (⟨t, .act x b⟩ :: h) = true)
    (a : AllBut but env (⟨t, .act x b⟩ :: h)) (m : Mandate) (hb : x.basis.under = some m)
    (hl : x.action.lasting = true)
    (sk : statusKeyOk h m 1 = true)
    (hw : (⟨tw, .sign 1 1 (.withdraw m)⟩ : Entry Action) ∈ h)
    (n : h.any (fun e => match e.ev with
      | .propose r _ => decide (r = x.run) && decide (tw < e.time)
      | _ => false) = true) : Breaks G7Withdrawn R but :=
  ⟨env, _, f, a, fun g => by
    have late := (g h t x b m tw 1 1 (List.suffix_refl _) hb hl (statusKeyOk_iff.1 sk) hw).2
    obtain ⟨⟨tb, ev⟩, hp, c⟩ := List.any_eq_true.1 n
    cases ev <;> simp only [Bool.false_eq_true] at c
    simp only [Bool.and_eq_true, decide_eq_true_eq] at c
    obtain ⟨rfl, c⟩ := c
    exact absurd (late tb _ hp) (Nat.not_le.2 c)⟩

/-- **An answer older than a new proposal or a recorded resumption fails the timestamp check.** The gate got
an answer for a payment that it then didn't make. The principal withdraws the mandate, and the same payment
is proposed again, with a new identifier or with the old one. Two decisions proposed before the same valid
answer can both use it. -/
theorem answer_serves_one_decision :
    let before := given outright ++ [.propose 1 finalPay] ++ answer 3 50 ++ [withdraws]
    follows world {} (runOf (before ++ [.propose 2 finalPay] ++ goes (final 2))) = false
      ∧ follows world {} (runOf (before ++ [.propose 1 finalPay] ++ goes (final 1))) = false := by
  decide

/-- An answer from before the decision is used again. `Configurations.baseline_withdrawal_refuted` gives a
separate baseline example without a designated status key. -/
theorem withdrawal_needs_statusFresh : Breaks G7Withdrawn { statusFresh := false } [] :=
  breaks_withdrawal world 7 4 (final 1) true
    (runOf (given outright ++ answer 2 50 ++ [withdraws, .propose 1 finalPay, .decide (final 1)]))
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)
/-- A stranger signs that the mandate is in force. -/
theorem withdrawal_needs_statusKey : Breaks G7Withdrawn { statusKey := false } [] :=
  breaks_withdrawal world 7 2 (final 1) true
    (runOf (given outright ++ [withdraws, .propose 1 finalPay, .sign 3 3 (.inForce outright 4 50),
      .status outright 3 (.inForce outright 4 50), .decide (final 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)

/-- A withdrawal that the holder of the status key signed stops the payment once it has arrived. One that
a stranger signed isn't a status answer. -/
theorem either_key_withdraws :
    follows world {} (runOf (given outright ++ [.sign 6 6 (.withdraw outright),
      .status outright 6 (.withdraw outright)] ++ goes (byMandate 1))) = false
    ∧ follows world {} (runOf (given outright ++ [.sign 3 3 (.withdraw outright),
      .status outright 3 (.withdraw outright)])) = false := by decide

theorem withdrawal_needs_mediated : Breaks G7Withdrawn {} [.mediated] :=
  breaks_withdrawal world 4 2 (final 1) false
    (runOf (given outright ++ [withdraws, .propose 1 finalPay])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)
/-- ASM-8. A restored backup has forgotten that the decision was taken up again. -/
theorem withdrawal_needs_stateKept : Breaks G7Withdrawn {} [.stateKept] :=
  breaks_withdrawal world 9 5 (final 1) true
    (runOf (given outright ++ [.propose 1 finalPay] ++ answer 3 50 ++ [withdraws, .propose 1 finalPay,
      .restore 1, .decide (final 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)
/-- ASM-9. The gate's clock is behind, so an old answer seems to be made after the decision began. -/
theorem withdrawal_needs_clockTrue : Breaks G7Withdrawn {} [.clockTrue] :=
  breaks_withdrawal { world with clock := fun _ => 2 } 7 4 (final 1) true
    (runOf (given outright ++ answer 2 50 ++ [withdraws, .propose 1 finalPay, .decide (final 1)]))
    (by decide)
    (allBut_of_check (fun n => absurd (List.mem_singleton.2 rfl) n) (fun _ _ _ h => h) (by decide)
      (by decide)) outright rfl rfl (by decide) (by decide) (by decide)
theorem withdrawal_needs_unforgeable : Breaks G7Withdrawn {} [.unforgeable] :=
  breaks_withdrawal world 6 2 (final 1) true
    (runOf (given outright ++ [withdraws, .propose 1 finalPay, .status outright 6 (.inForce outright 4 50),
      .decide (final 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)
/-- **The holder of the status key says "in force" after the withdrawal.** `07`, section 5.2, says
that this can happen. The row of G-7 in its section 6 doesn't list the assumption. -/
theorem withdrawal_needs_statusHonest : Breaks G7Withdrawn {} [.statusHonest] :=
  breaks_withdrawal world 7 2 (final 1) true
    (runOf (given outright ++ [withdraws, .propose 1 finalPay] ++ answer 4 50 ++ [.decide (final 1)]))
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    outright rfl rfl (by decide) (by decide) (by decide)

end Answerable.G7Needs
