-- AUTHORED-BY Claude Opus 5.6
import Answerable.G2
import Answerable.G1Needs

/-! # G-2: a run that meets it, and why each rule and assumption is needed

Item 1 may go to party 5 for purpose 1, with duty 3. Item 2 may go to nobody but party 4. -/

namespace Answerable.G2Needs
open G4Needs (goes paid approval request asked)
open G1Needs (outright byMandate read_ unshare approvedB approvedB_complete)

def open_ : Terms := { recipients := [4, 5], purposes := [1], duties := [3] }
def closed : Terms := { recipients := [4], purposes := [1], duties := [3] }
def bare : Terms := { recipients := [4, 5], purposes := [1], duties := [] }

/-- A payment order that carries an item. -/
def carrying (i : Nat) (t : Terms) : Action := { pay with items := [⟨i, t⟩] }
def writing : Action := { pay with text := some 1 }

/-- An item derived from item 1 goes out, with free text beside it. -/
theorem not_vacuous :
    let a := { carrying 3 open_ with text := some 1 }
    let run := runOf (given outright ++ [.label 1 open_ [], .label 3 open_ [1], .give (.item 1) true]
      ++ goes (byMandate 1 a))
    follows world {} run = true ∧ AllBut [] world run
      ∧ ∃ h t, Occurs run h ⟨t, .act (byMandate 1 a) true⟩ ∧ Carries h 3 open_ :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    _, 6, List.suffix_refl _, .own (s := 3) (ins := [1]) (by decide)⟩

/-! ## Items -/

theorem breaks_items {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action)
    (b : Bool) (h : Run Action) (i : Nat) (ts t₀ : Terms) (hi : ⟨i, ts⟩ ∈ x.action.items)
    (f : follows env R (⟨t, .act x b⟩ :: h) = true) (a : AllBut but env (⟨t, .act x b⟩ :: h))
    (ca : Carries h i t₀)
    (n : (env.recipientOk x.action.to_ x.action.purpose && t₀.allows x.action.to_ x.action.purpose
      && ts.atLeast t₀) = false) : Breaks G2Items R but :=
  ⟨env, _, f, a, fun g => by
    obtain ⟨r, g⟩ := g h t x b (List.suffix_refl _) _ hi
    simp [r, (g t₀ ca).1, (g t₀ ca).2] at n⟩

/-- A stranger, whom the mandate allows by name, but whom no trust framework establishes. -/
theorem items_need_recipient : Breaks G2Items { recipient := false } [] :=
  let any : Terms := { recipients := [3], purposes := [1], duties := [] }
  let a := { carrying 1 any with to_ := 3 }
  let m := { outright with grants := [{ grantPay with outright := true, to_ := some 3 }] }
  breaks_items world 4 (byMandate 1 a m) true
    (runOf (given m ++ [.label 1 any [], .decide (byMandate 1 a m)])) 1 any any
    (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 2) (ins := []) (by decide)) (by decide)
theorem items_need_itemTerms : Breaks G2Items { itemTerms := false } [] :=
  let x := byMandate 1 (carrying 2 closed)
  breaks_items world 4 x true (runOf (given outright ++ [.label 2 closed [], .decide x])) 2 closed
    closed (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 2) (ins := []) (by decide)) (by decide)
/-- The duty is lost on the way out. -/
theorem items_need_attach : Breaks G2Items { attach := false } [] :=
  let x := byMandate 1 (carrying 1 bare)
  breaks_items world 4 x true (runOf (given outright ++ [.label 1 open_ [], .decide x])) 1 bare
    open_ (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 2) (ins := []) (by decide)) (by decide)
/-- Item 3 is derived from item 2, which may not go to party 5, and is labeled as if it might. -/
theorem items_need_derive : Breaks G2Items { derive_ := false } [] :=
  let x := byMandate 1 (carrying 3 open_)
  breaks_items world 5 x true
    (runOf (given outright ++ [.label 2 closed [], .label 3 open_ [2], .decide x])) 3 open_ closed
    (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.derived (s := 3) (t := open_) (ins := [2])
      (g := runOf (given outright ++ [.label 2 closed []])) (mem_hist.2 (by decide))
      (List.mem_singleton.2 rfl) (.own (s := 2) (ins := []) (by decide)))
    (by decide)
theorem items_need_bareRead : Breaks G2Items { bareRead := false } [] :=
  let x := read_ (carrying 2 closed)
  breaks_items world 2 x true (runOf [.label 2 closed [], .decide x]) 2 closed closed (by decide)
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 0) (ins := []) (by decide)) (by decide)
theorem items_need_endAccess : Breaks G2Items { endAccess := false } [] :=
  let x := { unshare with action := carrying 2 closed }
  breaks_items world 2 x true (runOf [.label 2 closed [], .decide x]) 2 closed closed (by decide)
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 0) (ins := []) (by decide)) (by decide)
theorem items_need_mediated : Breaks G2Items {} [.mediated] :=
  let x := byMandate 1 (carrying 2 closed)
  breaks_items world 1 x false (runOf [.label 2 closed []]) 2 closed closed (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 0) (ins := []) (by decide)) (by decide)
/-- ASM-8. A restored backup has forgotten the label. -/
theorem items_need_stateKept : Breaks G2Items {} [.stateKept] :=
  let x := byMandate 1 (carrying 2 closed)
  breaks_items world 5 x true
    (runOf (given outright ++ [.label 2 closed [], .restore 1, .decide x])) 2 closed closed
    (by decide) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (.own (s := 2) (ins := []) (by decide)) (by decide)

/-! ## Free text -/

theorem not_approved {env : Env Action} {h : Run Action} {t : Time} {a : Action}
    (n : ∀ m, approvedB env h t a m = false) : ¬ ∃ m ap, ExactlyApproved env h t m ap a := by
  rintro ⟨m, ap, x⟩
  simpa [n m] using approvedB_complete env h t a x

theorem breaks_text {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action)
    (b : Bool) (h : Run Action) (s : Time) (i : Nat) (g : Bool) (t₀ : Terms)
    (ht : x.action.text ≠ none) (na : ∀ m, approvedB env h t x.action m = false)
    (f : follows env R (⟨t, .act x b⟩ :: h) = true) (a : AllBut but env (⟨t, .act x b⟩ :: h))
    (hg : (⟨s, .give (.item i) g⟩ : Entry Action) ∈ h) (ca : Carries h i t₀)
    (n : t₀.allows x.action.to_ x.action.purpose = false) : Breaks G2Text R but :=
  ⟨env, _, f, a, fun w => by
    simp [(w h t x b (List.suffix_refl _) ht (not_approved na)).1 s i g t₀ hg ca] at n⟩

/-- The core has read item 2, and writes to party 5. -/
theorem text_needs_context : Breaks G2Text { context := false } [] :=
  let x := byMandate 1 writing
  breaks_text world 5 x true
    (runOf (given outright ++ [.label 2 closed [], .give (.item 2) true, .decide x])) 3 2 true closed
    (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 2) (ins := []) (by decide)) (by decide)
/-- The core has read an admitted claim whose terms don't let it go to party 5. The gate refuses the text,
and lets it go once the principal has approved it. -/
theorem claims_count :
    let c : Claim := { source := 5, kind := 1, about := 4, value := 42, madeAt := 0, terms := closed }
    let x := byMandate 1 writing
    let before := given outright ++ [.sign 5 5 (.claim c), .verify 5 5 (.claim c), .admit c 1,
      .give (.claim c) true]
    let ap := { approval with covers := [writing] }
    follows world {} (runOf (before ++ goes x)) = false
      ∧ follows world {} (runOf (before ++ given { mandate with id := 2 }
        ++ asked ap { request with actions := [writing] }
        ++ goes (paid 2 { mandate with id := 2 } ap writing))) = true := by decide

theorem text_needs_derive : Breaks G2Text { derive_ := false } [] :=
  let x := byMandate 1 writing
  breaks_text world 6 x true
    (runOf (given outright ++ [.label 2 closed [], .label 3 open_ [2], .give (.item 3) true,
      .decide x])) 4 3 true closed (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
    (.derived (s := 3) (t := open_) (ins := [2])
      (g := runOf (given outright ++ [.label 2 closed []]))
      (mem_hist.2 (by decide))
      (List.mem_singleton.2 rfl) (.own (s := 2) (ins := []) (by decide)))
    (by decide)
/-- A public-read-tagged release with a populated text field. -/
theorem text_needs_bareRead : Breaks G2Text { bareRead := false } [] :=
  let x := read_ writing
  breaks_text world 3 x true (runOf [.label 2 closed [], .give (.item 2) true, .decide x]) 1 2 true
    closed (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 0) (ins := []) (by decide)) (by decide)
theorem text_needs_endAccess : Breaks G2Text { endAccess := false } [] :=
  let x := { unshare with action := writing }
  breaks_text world 3 x true (runOf [.label 2 closed [], .give (.item 2) true, .decide x]) 1 2 true
    closed (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 0) (ins := []) (by decide)) (by decide)
theorem text_needs_mediated : Breaks G2Text {} [.mediated] :=
  breaks_text world 2 (byMandate 1 writing) false
    (runOf [.label 2 closed [], .give (.item 2) true]) 1 2 true closed
    (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 0) (ins := []) (by decide)) (by decide)
/-- ASM-1. The core reads the item without the gate, so the gate doesn't know. -/
theorem text_needs_mediatedIn : Breaks G2Text {} [.mediatedIn] :=
  let x := byMandate 1 writing
  breaks_text world 5 x true
    (runOf (given outright ++ [.label 2 closed [], .give (.item 2) false, .decide x])) 3 2 false
    closed (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 2) (ins := []) (by decide)) (by decide)
theorem text_needs_stateKept : Breaks G2Text {} [.stateKept] :=
  let x := byMandate 1 writing
  breaks_text world 6 x true
    (runOf (given outright ++ [.label 2 closed [], .give (.item 2) true, .restore 1, .decide x])) 3 2
    true closed (by decide) (fun _ => rfl) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide) (.own (s := 2) (ins := []) (by decide)) (by decide)

end Answerable.G2Needs
