-- AUTHORED-BY Claude Opus 5.6
import Answerable.Examples
import Answerable.G4

/-! # G-4: a run that meets it, and why each rule and assumption is needed -/

namespace Answerable.G4Needs

def approval : Approval Action :=
  { request := 1, approver := 1, covers := [pay], relies := [], expires := 50 }
def request : Request := { id := 1, actions := [pay], unvouched := [] }
def paid (n : Nat) (m : Mandate := mandate) (ap := approval) (a := pay) : Act Action :=
  { run := n, action := a, basis := .approved m ap }

/-- The gate asks, the principal's device shows the request, they sign, and the gate verifies. -/
def asked (ap := approval) (r := request) (p : Party := 1) : List (Event Action) :=
  [.ask p r ap.covers, .display p r, .sign p p (.approval ap), .verify p p (.approval ap)]
def goes (x : Act Action) : List (Event Action) := [.decide x, .act x true]

/-- An ordinary approval: the payment is made. -/
def good : Run Action := runOf (given mandate ++ [.propose 1 pay] ++ asked ++ goes (paid 1))

/-- The hypotheses of `g4_exact_approval` can be met, by a run in which an approved payment
happens. -/
theorem not_vacuous : follows world {} good = true ∧ AllBut [] world good
    ∧ ∃ h t, Occurs good h ⟨t, .act (paid 1) true⟩ :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 8, List.suffix_refl _⟩

/-- A request that shows three payments, and the approval of all of them. -/
def batchRequest : Request :=
  { id := 1, actions := [pay, { pay with amount := 9 }, { pay with amount := 8 }], unvouched := [] }
def batch : Approval Action := { approval with covers := batchRequest.actions }

/-- Accepting offer 3, and delivering what it needs. The principal may approve both. -/
def acceptance : Action := { pay with kind := .accept 3 }
def delivery : Action := { pay with kind := .deliver 3 }
def trade : Mandate :=
  { mandate with grants := [{ grantPay with kind := .accept 3 }, { grantPay with kind := .deliver 3 }] }
def bothRequest : Request := { id := 1, actions := [acceptance, delivery], unvouched := [] }
def both : Approval Action := { approval with covers := bothRequest.actions }

/-- One yes to an acceptance and its delivery: both go out, in that order. -/
theorem pair_not_vacuous :
    let run := runOf (given trade ++ asked both bothRequest ++ goes (paid 1 trade both acceptance)
      ++ goes (paid 2 trade both delivery))
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .act (paid 2 trade both delivery) true⟩ :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 9, List.suffix_refl _⟩

/-- Shorthand: the last event of the run is an action that isn't exactly approved. -/
theorem breaks {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action)
    (h : Run Action) (m : Mandate) (ap : Approval Action) (hb : x.basis = .approved m ap)
    (f : follows env R (⟨t, .act x true⟩ :: h) = true) (a : AllBut but env (⟨t, .act x true⟩ :: h))
    (n : ¬ ExactlyApproved env h t m ap x.action) : Breaks G4 R but :=
  ⟨env, _, f, a, fun g => n (g h t x m ap (List.suffix_refl _) hb)⟩

/-! ## Each rule is needed -/

/-- The approver wasn't shown it: no approver's signature in the past fits. -/
theorem not_shown {env : Env Action} {h : Run Action} {t : Time} {m : Mandate} {ap : Approval Action}
    {a : Action}
    (n : h.all (fun e => match e.ev with
      | .ask p r b => !(decide (p = ap.approver) && decide (b = ap.covers)
          && decide (r.actions.map env.digest = ap.covers) && decide (a ∈ r.actions))
      | _ => true) = true) : ¬ ExactlyApproved env h t m ap a := by
  rintro ⟨_, ⟨r, ⟨⟨t₁, _, _, _, g, g', o, d, k⟩, _, e, _⟩, i, _⟩, _, _, _⟩
  have := List.all_eq_true.1 n _ (o.sub (d.sub k))
  simp [i, e] at this

theorem not_signed {env : Env Action} {h : Run Action} {t : Time} {m : Mandate}
    {ap : Approval Action} {a : Action}
    (n : h.all (fun e => match e.ev with
      | .sign p _ s => !(decide (p = ap.approver) && decide (s = .approval ap))
      | _ => true) = true) : ¬ ExactlyApproved env h t m ap a := by
  rintro ⟨_, ⟨_, ⟨⟨_, _, _, _, _, _, o, _⟩, _⟩, _⟩, _, _, _⟩
  simpa using List.all_eq_true.1 n _ o.mem

/-- A stranger signs with their own key and says they are the principal. -/
theorem needs_keyLookup : Breaks G4 { keyLookup := false } [] :=
  breaks world 6 (paid 1)
    (runOf (given mandate ++ [.propose 1 pay, .sign 3 3 (.approval approval),
      .verify 1 3 (.approval approval), .decide (paid 1)])) mandate approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (not_signed (by decide))

/-- The mandate doesn't say to whom. The principal may approve payments under it, and it is read as
"to anyone". -/
theorem needs_named : Breaks G4 { named := false } [] :=
  let m := { mandate with grants := [{ grantPay with to_ := none }] }
  breaks world 7 (paid 1 m)
    (runOf (given m ++ asked ++ [.decide (paid 1 m)])) m approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => absurd e.mayApprove (by decide))

/-- Someone the mandate doesn't name says yes. -/
theorem needs_approver : Breaks G4 { approver := false } [] :=
  let ap := { approval with approver := 4 }
  breaks world 7 (paid 1 mandate ap)
    (runOf (given mandate ++ asked ap request 4 ++ [.decide (paid 1 mandate ap)])) mandate ap rfl
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => absurd e.mayApprove (by decide))

/-- The core swaps the action after the yes. -/
theorem needs_exact : Breaks G4 { exact := false } [] :=
  let a := { pay with amount := 9 }
  breaks world 7 (paid 1 mandate approval a)
    (runOf (given mandate ++ asked ++ [.decide (paid 1 mandate approval a)])) mandate approval rfl
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (not_shown (by decide))

/-- The approval is used after its end. -/
theorem needs_approvalExpiry : Breaks G4 { approvalExpiry := false } [] :=
  breaks world 60 (paid 1) (runOf (given mandate ++ asked ++ [.decide (paid 1)])) mandate
    approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => absurd e.live (by decide))

/-- One yes, two payments. -/
theorem needs_once : Breaks G4 { once := false } [] :=
  breaks world 9 (paid 2)
    (runOf (given mandate ++ asked ++ goes (paid 1) ++ [.decide (paid 2)])) mandate approval rfl
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => e.once 7 (paid 1) mandate (by decide) rfl rfl)

/-- The core writes the request: the approver reads "pay 1", and approves the digest of "pay 10". -/
theorem needs_builtFromAction : Breaks G4 { builtFromAction := false } [] :=
  let r : Request := { id := 1, actions := [{ pay with amount := 1 }], unvouched := [] }
  breaks world 7 (paid 1) (runOf (given mandate ++ asked approval r ++ [.decide (paid 1)]))
    mandate approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (not_shown (by decide))

/-- One request with three payments, and one yes. -/
theorem needs_oneOrPair : Breaks G4 { oneOrPair := false } [] :=
  breaks world 7 (paid 1 mandate batch)
    (runOf (given mandate ++ asked batch batchRequest ++ [.decide (paid 1 mandate batch)])) mandate
    batch rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    fun ⟨_, ⟨r, ⟨_, _, e, _⟩, _, p⟩, _, _, _⟩ => by
      have e : r.actions = batchRequest.actions := by simpa [world, batch] using e.symm
      rw [e] at p; exact absurd p (by decide)

/-- What the offer needs goes out before the offer is accepted, or after the offer was withdrawn. -/
theorem needs_pairOrder : Breaks G4 { pairOrder := false } [] :=
  breaks world 7 (paid 1 trade both delivery)
    (runOf (given trade ++ asked both bothRequest ++ [.decide (paid 1 trade both delivery)])) trade
    both rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => by
      obtain ⟨⟨t', y, _, hy, _⟩, _⟩ := e.inOrder 3 rfl (by decide)
      simp [runOf, given, asked] at hy)

/-- Two questions share an identifier, so the yes to one could be taken for a yes to the other. -/
theorem needs_newRequest : Breaks G4 { newRequest := false } [] :=
  let other : Request := { id := 1, actions := [{ pay with amount := 1 }], unvouched := [] }
  breaks world 8 (paid 1)
    (runOf (given mandate ++ [.ask 1 other other.actions] ++ asked ++ [.decide (paid 1)])) mandate
    approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    fun ⟨_, ⟨r, ⟨_, i, _, _, only⟩, _⟩, _, _, _⟩ => by
      have a := only 2 1 other other.actions (by decide) i
      have b := only 3 1 request approval.covers (by decide) i
      exact absurd (a.trans b.symm) (by decide)

theorem delivery_lapses :
    follows world {} (runOf (given trade ++ asked both bothRequest
      ++ goes (paid 1 trade both acceptance) ++ [.offerEnded 3]
      ++ goes (paid 2 trade both delivery))) = false := by decide

/-! ## Each assumption is needed -/

/-- ASM-8. A restored backup has forgotten that the approval was used. -/
theorem needs_stateKept : Breaks G4 {} [.stateKept] :=
  breaks world 10 (paid 2)
    (runOf (given mandate ++ asked ++ goes (paid 1) ++ [.restore 1, .decide (paid 2)])) mandate
    approval rfl
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun e => e.once 7 (paid 1) mandate (by decide) rfl rfl)

/-- ASM-9. The gate's clock has stopped. -/
theorem needs_clockTrue : Breaks G4 {} [.clockTrue] :=
  breaks { world with clock := fun _ => 0 } 60 (paid 1)
    (runOf (given mandate ++ asked ++ [.decide (paid 1)])) mandate approval rfl (by decide)
    (allBut_of_check (fun n => absurd (List.mem_singleton.2 rfl) n) (fun _ _ _ h => h) (by decide)
      (by decide))
    (fun e => absurd e.live (by decide))

/-- ASM-14. Someone forges the approval. -/
theorem needs_unforgeable : Breaks G4 {} [.unforgeable] :=
  breaks world 4 (paid 1)
    (runOf (given mandate ++ [.verify 1 1 (.approval approval), .decide (paid 1)])) mandate approval
    rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (not_signed (by decide))

/-- ASM-14. Two actions have one digest. -/
theorem needs_digestExact : Breaks G4 {} [.digestExact] :=
  let a := { pay with amount := 9 }
  breaks { world with digest := fun _ => pay } 7 (paid 1 mandate approval a)
    (runOf (given mandate ++ asked ++ [.decide (paid 1 mandate approval a)])) mandate approval rfl
    (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun n => absurd (List.mem_singleton.2 rfl) n) (by decide)
      (by decide))
    (not_shown (by decide))

/-- ASM-15. The identity profile gives a stranger's key for the principal's name. -/
theorem needs_keysAreParties : Breaks G4 {} [.keysAreParties] :=
  breaks { world with gives := fun n k _ => decide (n = k) || decide (n = 1 ∧ k = 3) } 6 (paid 1)
    (runOf (given mandate ++ [.propose 1 pay, .sign 3 3 (.approval approval),
      .verify 1 3 (.approval approval), .decide (paid 1)])) mandate approval rfl (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide))
    (not_signed (by decide))

/-- ASM-10. The principal's device signs what it never showed. -/
theorem needs_devicesHonest : Breaks G4 {} [.devicesHonest] :=
  breaks world 5 (paid 1)
    (runOf (given mandate ++ [.sign 1 1 (.approval approval), .verify 1 1 (.approval approval),
      .decide (paid 1)])) mandate approval rfl (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (not_shown (by decide))

end Answerable.G4Needs
