-- AUTHORED-BY Claude Opus 5.6
import Answerable.G3
import Answerable.G1Needs

/-! # G-3: runs that meet it, and why each rule and assumption is needed

Party 5 is an accepted source, except about party 3. An action on object 8 depends on a claim of kind 1
about party 4. `world` accepts a claim for 10 units of time, lets a person choose to
rely on claims of kind 7, and can't keep duty 99. -/

namespace Answerable.G3Needs
open G4Needs (goes asked)
open G1Needs (outright byMandate approvedB approvedB_complete)

def claim : Claim :=
  { source := 5, kind := 1, about := 4, value := 42, madeAt := 0,
    terms := { recipients := [2, 5], purposes := [1], duties := [] } }
def says (c : Claim) (p : Party := 5) (k : Key := 5) : List (Event Action) :=
  [.sign p k (.claim c), .verify c.source k (.claim c)]
/-- A payment that rests on the claim. -/
def resting (c : Claim) (n : Nat := 1) : Act Action := byMandate n { pay with rests := [c] }

/-! ## What reaches the core -/

theorem content_not_vacuous :
    let run := runOf (says claim ++ [.admit claim 1, .give (.claim claim) true, .give (.raw 1 true) true])
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .give (.claim claim) true⟩ :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 3, List.suffix_cons ..⟩

/-- Nobody accepted signed the claim. -/
theorem not_vouched {env : Env Action} {h : Run Action} {c : Claim} {p : Purpose}
    (n : (!(h.any fun e => match e.ev with
        | .sign q _ s => decide (q = c.source) && decide (s = .claim c) | _ => false)
      || !env.accepts c.source c.kind c.about p || !env.canKeep c.terms.duties
      || !decide (p ∈ c.terms.purposes)) = true) : ¬ Vouched env h c p := by
  rintro ⟨⟨t, k, m⟩, a, d, u⟩
  simp only [a, d, u, decide_true, Bool.not_true, Bool.or_false, Bool.not_eq_true', List.any_eq_false] at n
  simpa using n _ m

theorem breaks_claim {R : Rules} {but : List Asm} (env : Env Action) (es : List (Event Action))
    (c : Claim) (f : follows env R (runOf (es ++ [.give (.claim c) true])) = true)
    (a : AllBut but env (runOf (es ++ [.give (.claim c) true])))
    (o : (runOf (es ++ [.give (.claim c) true])).head? = some ⟨es.length, .give (.claim c) true⟩)
    (n : ∀ p, ¬ Vouched env (runOf (es ++ [.give (.claim c) true])).tail c p) :
    Breaks G3Content R but :=
  ⟨env, _, f, a, fun g => by
    obtain ⟨h, e⟩ := List.head?_eq_some_iff.1 o
    rw [e] at g n
    obtain ⟨_, p, v⟩ := g h _ (.claim c) true (List.suffix_refl _)
    exact n p v⟩

theorem content_needs_keyLookup : Breaks G3Content { keyLookup := false } [] :=
  breaks_claim world (says claim 3 3 ++ [.admit claim 1]) claim (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)
/-- A genuine signature of a source that nobody accepts. -/
theorem content_needs_accepted : Breaks G3Content { accepted := false } [] :=
  let c := { claim with source := 3 }
  breaks_claim world (says c 3 3 ++ [.admit c 1]) c (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)
theorem content_needs_keepTerms : Breaks G3Content { keepTerms := false } [] :=
  let c := { claim with terms := { claim.terms with duties := [99] } }
  breaks_claim world (says c ++ [.admit c 1]) c (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)
theorem content_needs_admittedOnly : Breaks G3Content { admittedOnly := false } [] :=
  breaks_claim world [] claim (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)
theorem content_needs_labeled : Breaks G3Content { labeled := false } [] :=
  ⟨world, runOf [.give (.raw 1 false) true], by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    fun g => absurd (g _ 0 (.raw 1 false) true (List.suffix_refl _)).2 (by decide)⟩
/-- An ordinary item reaches the core without a prior label. -/
theorem content_needs_itemLabeled : Breaks G3Content { itemLabeled := false } [] :=
  ⟨world, runOf [.give (.item 1) true], by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    fun g => by
      obtain ⟨_, _, _, _, m⟩ := g _ 0 (.item 1) true (List.suffix_refl _)
      cases m⟩
/-- ASM-1. The core reads a page without the gate. -/
theorem content_needs_mediatedIn : Breaks G3Content {} [.mediatedIn] :=
  ⟨world, runOf [.give (.raw 1 false) false], by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    fun g => absurd (g _ 0 (.raw 1 false) false (List.suffix_refl _)).1 (by decide)⟩
theorem content_needs_unforgeable : Breaks G3Content {} [.unforgeable] :=
  breaks_claim world [.verify 5 5 (.claim claim), .admit claim 1] claim (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)
theorem content_needs_keysAreParties : Breaks G3Content {} [.keysAreParties] :=
  breaks_claim { world with gives := fun n k _ => decide (n = k) || decide (n = 5 ∧ k = 3) }
    (says claim 3 3 ++ [.admit claim 1]) claim (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide)) rfl
    (fun _ => not_vouched rfl)

/-! ## What supports an action -/

/-- A statement of a kind that a person may choose to rely on, from someone nobody vouches for. -/
def word : Claim := { claim with source := 4, kind := 7 }
def wordPay : Action := { pay with rests := [word] }
def wordApproval : Approval Action :=
  { request := 1, approver := 1, covers := [wordPay], relies := [word], expires := 50 }
def onWord (ap := wordApproval) : Act Action :=
  { run := 2, action := wordPay, basis := .approved mandate ap }
def wordRequest : Request := { id := 1, actions := [wordPay], unvouched := [word] }

/-- One payment rests on an admitted claim, and one on a statement that the principal chose to rely
on. -/
theorem support_not_vacuous :
    let run := runOf (given outright ++ says claim ++ [.admit claim 1] ++ goes (resting claim)
      ++ given { mandate with id := 1 } ++ [.arrive word] ++ asked wordApproval wordRequest ++ goes onWord)
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .act onWord true⟩ :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 15, List.suffix_refl _⟩

/-- A payment for order 8, which depends on a claim of kind 1 about party 4. -/
def order8 (rests : List Claim) : Action := { pay with object := 8, rests := rests }
def mandate8 : Mandate :=
  { outright with grants := [{ grantPay with object := some 8, outright := true }] }

/-- It goes out on that claim. It doesn't on a claim about somebody else, though the source is accepted
and the claim is admitted. Nor is a claim admitted when the source isn't accepted about its subject. -/
theorem subject_counts :
    let other := { claim with about := 6 }
    follows world {} (runOf (given mandate8 ++ says claim ++ [.admit claim 1]
        ++ goes (byMandate 1 (order8 [claim]) mandate8))) = true
      ∧ follows world {} (runOf (given mandate8 ++ says other ++ [.admit other 1]
        ++ goes (byMandate 1 (order8 [other]) mandate8))) = false
      ∧ follows world {} (runOf (says { claim with about := 3 }
        ++ [.admit { claim with about := 3 } 1])) = false := by decide

theorem breaks_support {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action)
    (b : Bool) (h : Run Action) (c : Claim) (hc : c ∈ x.action.rests)
    (f : follows env R (⟨t, .act x b⟩ :: h) = true) (a : AllBut but env (⟨t, .act x b⟩ :: h))
    (nv : ¬ (Vouched env h c x.action.purpose ∧ FreshAt env t c))
    (np : ¬ ChosenByPerson env h t c x.action) : Breaks G3Support R but :=
  ⟨env, _, f, a, fun g => ((g h t x b (List.suffix_refl _)).2 c hc).elim nv np⟩

/-- The claim isn't of a kind that a person may choose to rely on. -/
theorem no_choice {env : Env Action} {h : Run Action} {t : Time} {c : Claim} {a : Action}
    (n : env.mayRely c.kind = false) : ¬ ChosenByPerson env h t c a :=
  fun p => absurd p.1 (by simp [n])

/-- No approval in the past was exact and valid, for any mandate. -/
theorem no_approval {env : Env Action} {h : Run Action} {t : Time} {c : Claim} {a : Action}
    (n : ∀ m, approvedB env h t a m = false) : ¬ ChosenByPerson env h t c a := by
  rintro ⟨_, m, ap, _, x, _⟩
  simpa [n m] using approvedB_complete env h t a x

theorem support_needs_keyLookup : Breaks G3Support { keyLookup := false } [] :=
  breaks_support world 6 (resting claim) true
    (runOf (given outright ++ says claim 3 3 ++ [.admit claim 1, .decide (resting claim)])) claim
    (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
theorem support_needs_accepted : Breaks G3Support { accepted := false } [] :=
  let c := { claim with source := 3 }
  breaks_support world 6 (resting c) true
    (runOf (given outright ++ says c 3 3 ++ [.admit c 1, .decide (resting c)])) c (by decide)
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
theorem support_needs_keepTerms : Breaks G3Support { keepTerms := false } [] :=
  let c := { claim with terms := { claim.terms with duties := [99] } }
  breaks_support world 5 (resting c) true
    (runOf (given outright ++ says c ++ [.admit c 1, .decide (resting c)])) c (by decide)
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
/-- The claim was fresh when it was admitted, and is old when it is used. -/
theorem support_needs_fresh : Breaks G3Support { fresh := false } [] :=
  breaks_support world 60 (resting claim) true
    (runOf (given outright ++ says claim ++ [.admit claim 1, .decide (resting claim)])) claim
    (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => absurd v.2.2 (by decide)) (no_choice rfl)
theorem support_needs_support : Breaks G3Support { support := false } [] :=
  breaks_support world 3 (resting claim) true
    (runOf (given outright ++ [.decide (resting claim)])) claim (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
/-- The payment names no claim, though it depends on one. -/
theorem support_needs_needed : Breaks G3Support { needed := false } [] :=
  let x := byMandate 1 (order8 []) mandate8
  ⟨world, ⟨3, .act x true⟩ :: runOf (given mandate8 ++ [.decide x]), by decide,
    allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide), fun g => by
      obtain ⟨c, m, _⟩ := (g _ 3 x true (List.suffix_refl _)).1 (fun _ e => by cases e) (1, 4) (by decide)
      cases m⟩
theorem support_needs_endAccess : Breaks G3Support { endAccess := false } [] :=
  let x := { G1Needs.unshare with action := { G1Needs.unshare.action with rests := [claim] } }
  breaks_support world 1 x true (runOf [.decide x]) claim (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
theorem support_needs_mediated : Breaks G3Support {} [.mediated] :=
  breaks_support world 0 (resting claim) false [] claim (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
theorem support_needs_clockTrue : Breaks G3Support {} [.clockTrue] :=
  breaks_support { world with clock := fun _ => 0 } 900 (resting claim) true
    (runOf (given outright ++ says claim ++ [.admit claim 1, .decide (resting claim)])) claim
    (by decide) (by decide)
    (allBut_of_check (fun n => absurd (List.mem_singleton.2 rfl) n) (fun _ _ _ h => h) (by decide)
      (by decide))
    (fun v => absurd v.2.2 (by decide)) (no_choice rfl)
theorem support_needs_unforgeable : Breaks G3Support {} [.unforgeable] :=
  breaks_support world 5 (resting claim) true
    (runOf (given outright ++ [.verify 5 5 (.claim claim), .admit claim 1, .decide (resting claim)]))
    claim (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)
theorem support_needs_keysAreParties : Breaks G3Support {} [.keysAreParties] :=
  breaks_support { world with gives := fun n k _ => decide (n = k) || decide (n = 5 ∧ k = 3) } 5
    (resting claim) true
    (runOf (given outright ++ says claim 3 3 ++ [.admit claim 1, .decide (resting claim)])) claim
    (by decide) (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_choice rfl)

/-! The exception, a statement that a person chose to rely on, uses all rules and assumptions of G-4.
`G4Needs` shows why G-4 needs each. Two of them are shown again here, for this case. -/

/-- One yes, two payments. The second one rests on a choice nobody made. -/
theorem support_needs_once : Breaks G3Support { once := false } [] :=
  breaks_support world 10 { onWord with run := 3 } true
    (runOf (given mandate ++ [.arrive word] ++ asked wordApproval wordRequest ++ goes onWord
      ++ [.decide { onWord with run := 3 }])) word (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_approval fun m => by
      have : (m.grants.any fun g => covers {} g wordPay && decide (1 ∈ g.approvers)) = true ∨
          (m.grants.any fun g => covers {} g wordPay && decide (1 ∈ g.approvers)) = false := by
        cases (m.grants.any fun g => covers {} g wordPay && decide (1 ∈ g.approvers)) <;> simp
      rcases this with e | e <;>
        simp [approvedB, runOf, given, asked, goes, onWord, wordApproval, wordPay, List.zipIdx])
/-- The approval lists a claim for which no arrival was recorded. -/
theorem support_needs_showArrived : Breaks G3Support { showArrived := false } [] :=
  breaks_support world 7 onWord true
    (runOf (given mandate ++ asked wordApproval wordRequest ++ [.decide onWord])) word (by decide)
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (by
      rintro ⟨_, _, _, _, _, _, _, _, t, _, g, o, m⟩
      have : (runOf (given mandate ++ asked wordApproval wordRequest ++ [.decide onWord])).all
        (fun e => decide (e.ev ≠ .arrive word)) = true := by decide
      simpa using List.all_eq_true.1 this _ (o.sub m))
/-- ASM-10. The device never showed that nobody vouches for the statement. -/
theorem support_needs_devicesHonest : Breaks G3Support {} [.devicesHonest] :=
  breaks_support world 5 onWord true
    (runOf (given mandate ++ [.sign 1 1 (.approval wordApproval), .verify 1 1 (.approval wordApproval),
      .decide onWord])) word (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (fun v => not_vouched (by decide) v.1) (no_approval fun m => by
      simp [approvedB, runOf, given, List.zipIdx])

end Answerable.G3Needs
