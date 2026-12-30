-- AUTHORED-BY Claude Opus 5.6
import Answerable.G1
import Answerable.G4Needs

/-! # G-1: a run that meets it, and why each rule and assumption is needed -/

namespace Answerable.G1Needs
open G4Needs (approval request paid asked goes)

section
variable (env : Env Action) (h : Run Action) (t : Time) (a : Action)

def approvedB (m : Mandate) : Bool := h.any fun e => match e.ev with
  | .sign p _ (.approval ap) => decide (p = ap.approver)
      && (m.grants.any fun g => covers {} g a && decide (ap.approver ∈ g.approvers))
      && decide (t < ap.expires)
      && (h.all fun e => match e.ev with
        | .act y true => match y.basis with
            | .approved _ ap' => !(decide (ap' = ap) && decide (y.action = a))
            | _ => true
        | _ => true)
      && (h.any fun e => match e.ev with
        | .ask p r b => decide (p = ap.approver) && decide (b = ap.covers) && decide (a ∈ r.actions)
            && decide (r.id = ap.request)
            && (h.all fun e => match e.ev with
              | .ask _ r' _ => !decide (r'.id = r.id) || decide (r' = r)
              | _ => true)
            && decide (r.actions.map env.digest = ap.covers) && oneOrPair r.actions
            && (h.any fun e => decide (e.ev = .display p r))
        | _ => false)
      && (match a.kind with
        | .deliver o => decide (ap.covers.length ≤ 1)
            || ((h.any fun e => match e.ev with
                | .act y true => decide (y.action.kind = .accept o)
                | _ => false) && !h.any fun e => decide (e.ev = .offerEnded o))
        | _ => true)
  | _ => false

def endsB : Bool := match a.kind with
  | .endAccess g => (a.bare && decide (a.object = g)) && h.any fun e => match e.ev with
      | .act y true => match y.action.kind with
          | .giveAccess g' u => decide (g' = g) && decide (y.action.to_ = a.to_)
              && (decide (u ≤ t) || (h.any fun e => decide (e.ev = .unfinished g))
                || h.any fun e => match e.ev with
                  | .sign p _ s => decide (p = env.principal) && decide (s = .endAccess g)
                  | _ => false)
          | _ => false
      | _ => false
  | _ => false

def authorizedB : Bool :=
  (h.any fun e => match e.ev with
    | .sign p _ (.mandate m) => decide (p = env.principal) && decide (m.principal = env.principal)
        && decide (m.agent = env.self) && decide (m.starts ≤ t) && decide (t < m.ends)
        && decide (a.kind ∉ m.prohibits) && decide (spent m.id h + a.amount ≤ m.budget)
        && (h.all fun e => match e.ev with
          | .status m' _ s => !(decide (m' = m) && decide (s = .withdraw m))
          | _ => true)
        && ((m.grants.any fun g => covers {} g a && g.outright) || approvedB env h t a m)
    | _ => false)
  || (decide (a.kind = .publicRead) && a.bare && env.plain a.object) || endsB env h t a

theorem approvedB_complete {m : Mandate} {ap : Approval Action}
    (x : ExactlyApproved env h t m ap a) : approvedB env h t a m = true := by
  obtain ⟨⟨g, gm, gc, ga⟩, ⟨r, ⟨⟨t₁, t₂, t₃, k, h', h'', o, hd, ha⟩, hi, hm, _, only⟩, hr, hp⟩,
    hl, hu, hq⟩ := x
  refine List.any_eq_true.2 ⟨_, o.mem, ?_⟩
  simp only [Bool.and_eq_true, decide_eq_true_eq, true_and]
  refine ⟨⟨⟨⟨List.any_eq_true.2 ⟨g, gm, by simp [gc, ga]⟩, hl⟩, List.all_eq_true.2 ?_⟩,
    List.any_eq_true.2 ⟨_, o.sub (hd.sub ha), ?_⟩⟩, ?_⟩
  · rintro ⟨s, ev⟩ hs
    dsimp only
    split
    · rename_i y
      split
      · rename_i m' ap' hb
        by_cases e : ap' = ap
        · subst e; simp [hu s y m' hs hb]
        · simp [e]
      · rfl
    · rfl
  · simp only [Bool.and_eq_true, decide_eq_true_eq, true_and]
    refine ⟨⟨⟨⟨⟨hr, hi.symm⟩, List.all_eq_true.2 ?_⟩, hm.symm⟩, hp⟩,
      List.any_eq_true.2 ⟨_, o.sub hd.mem, by simp⟩⟩
    rintro ⟨s, ev⟩ hs
    dsimp only
    split
    · rename_i p' r' b'
      by_cases e : r'.id = r.id
      · simp [only s p' r' b' hs e]
      · simp [e]
    · rfl
  · split
    · rename_i o' hk
      by_cases two : 1 < ap.covers.length
      · obtain ⟨⟨t', y, m', hy, _, yk, _⟩, live⟩ := hq o' hk two
        simp only [Bool.or_eq_true, Bool.and_eq_true, Bool.not_eq_true', List.any_eq_false]
        refine .inr ⟨List.any_eq_true.2 ⟨_, hy, by simp [yk]⟩, ?_⟩
        rintro ⟨s, ev⟩ hs c
        obtain rfl : ev = .offerEnded o' := of_decide_eq_true c
        exact live s hs
      · simp only [Bool.or_eq_true, decide_eq_true_eq]; exact .inl (by omega)
    · rfl

theorem endsB_complete (x : EndsOwnAccess env h t a) : endsB env h t a = true := by
  obtain ⟨g, u, t', y, hk, ⟨hb, ho⟩, hm, yk, yp, why⟩ := x
  simp only [endsB, hk, hb, ho, decide_true, Bool.true_and]
  refine List.any_eq_true.2 ⟨_, hm, ?_⟩
  simp only [yk, yp, decide_true, Bool.true_and, Bool.or_eq_true, decide_eq_true_eq]
  rcases why with w | ⟨s, w⟩ | ⟨s, k, w⟩
  · exact .inl (.inl w)
  · exact .inl (.inr (List.any_eq_true.2 ⟨_, w, by simp⟩))
  · exact .inr (List.any_eq_true.2 ⟨_, w, by simp⟩)

/-- So a run in which `authorizedB` is false holds an action that isn't authorized. -/
theorem authorizedB_complete (x : Authorized env h t a) : authorizedB env h t a = true := by
  have force : ∀ m, InForce env h t m a →
      ((m.grants.any fun g => covers {} g a && g.outright) || approvedB env h t a m) = true →
        authorizedB env h t a = true := by
    rintro m ⟨⟨s, k, hs⟩, ⟨m₁, m₂⟩, w₁, w₂, pr, li, nw⟩ why
    simp only [authorizedB, Bool.or_eq_true]
    refine .inl (.inl (List.any_eq_true.2 ⟨_, hs, ?_⟩))
    simp only [Bool.and_eq_true, decide_eq_true_eq, true_and]
    refine ⟨⟨⟨⟨⟨⟨⟨m₁, m₂⟩, w₁⟩, w₂⟩, pr⟩, li⟩, List.all_eq_true.2 ?_⟩, why⟩
    rintro ⟨s', ev⟩ hs'
    dsimp only
    split
    · rename_i p k' st
      by_cases e₁ : p = m
      · by_cases e₂ : st = .withdraw m
        · subst e₁ e₂; exact absurd hs' (nw s' k')
        · simp [e₂]
      · simp [e₁]
    · rfl
  rcases x with ⟨m, f, g, gm, gc, go⟩ | ⟨m, ap, f, e⟩ | ⟨hk, hb, hp⟩ | e
  · exact force m f (by simp only [Bool.or_eq_true]
                        exact .inl (List.any_eq_true.2 ⟨g, gm, by simp [gc, go]⟩))
  · exact force m f (by simp [approvedB_complete env h t a e])
  · simp [authorizedB, hk, hb, hp]
  · simp [authorizedB, endsB_complete env h t a e]

end

/-! ## Runs -/

/-- The payment, allowed outright, and a grant of access to party 5 until time 20. -/
def outright : Mandate :=
  { mandate with grants := [{ grantPay with outright := true, approvers := [] },
      { kind := .giveAccess 9 20, to_ := some 5, object := some 0, maxAmount := some 0,
        purpose := some 1, outright := true, approvers := [] }] }
def byMandate (n : Nat) (a := pay) (m := outright) : Act Action :=
  { run := n, action := a, basis := .mandate m }
def share : Action := { pay with kind := .giveAccess 9 20, object := 0, amount := 0 }
def unshare : Act Action :=
  { run := 9, action := { pay with kind := .endAccess 9, object := 9, amount := 0 },
    basis := .endAccess }
def read_ (a := { pay with kind := .publicRead, to_ := 3, amount := 0 }) : Act Action :=
  { run := 8, action := a, basis := .publicRead }

/-- All four ways to act: outright, on approval, a public read, and ending access after a stop. -/
def good : Run Action := runOf (given outright ++ goes (byMandate 1) ++ goes (byMandate 2 share)
  ++ given { mandate with id := 2 } ++ asked ++ goes (paid 3 { mandate with id := 2 }) ++ goes read_
  ++ [.sign 1 1 .stop, .verify 1 1 .stop, .sign 1 1 (.endAccess 9), .verify 1 1 (.endAccess 9)]
  ++ goes unshare)

theorem not_vacuous : follows world {} good = true ∧ AllBut [] world good
    ∧ (∃ h t, Occurs good h ⟨t, .act unshare true⟩)
    ∧ (good.filter fun e => match e.ev with | .act .. => true | _ => false).length = 5 :=
  ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide),
    ⟨_, 21, List.suffix_refl _⟩, by decide⟩

theorem breaks {R : Rules} {but : List Asm} (env : Env Action) (t : Time) (x : Act Action) (b : Bool)
    (h : Run Action) (f : follows env R (⟨t, .act x b⟩ :: h) = true)
    (a : AllBut but env (⟨t, .act x b⟩ :: h)) (n : authorizedB env h t x.action = false) :
    Breaks G1 R but :=
  ⟨env, _, f, a, fun g => by
    simpa [n] using authorizedB_complete env h t x.action (g h t x b (List.suffix_refl _))⟩

/-- The same, in the small world, with every assumption met. -/
theorem breaks_rule {R : Rules} (t : Time) (x : Act Action) (es : List (Event Action))
    (f : follows world R (⟨t, .act x true⟩ :: runOf es) = true)
    (ho : (hist (⟨t, .act x true⟩ :: runOf es)).all
      (fun (e, h) => h.all fun e' => decide (e'.time ≤ e.time)) = true)
    (c : Asm.all.all (fun a => a.check world (⟨t, .act x true⟩ :: runOf es)) = true)
    (n : authorizedB world (runOf es) t x.action = false) : Breaks G1 R [] :=
  breaks world t x true _ f
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) ho (by simpa using c)) n

/-! ## Each rule is needed -/

theorem needs_keyLookup : Breaks G1 { keyLookup := false } [] :=
  breaks_rule 3 (byMandate 1) [.sign 3 3 (.mandate outright), .verify 1 3 (.mandate outright),
    .decide (byMandate 1)] (by decide) (by decide) (by decide) (by decide)
theorem needs_mandateVerified : Breaks G1 { mandateVerified := false } [] :=
  breaks_rule 1 (byMandate 1) [.decide (byMandate 1)]
    (by decide) (by decide) (by decide) (by decide)
theorem needs_mandateWindow : Breaks G1 { mandateWindow := false } [] :=
  breaks_rule 1000 (byMandate 1) (given outright ++ [.decide (byMandate 1)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_named : Breaks G1 { named := false } [] :=
  let m := { outright with grants := [{ grantPay with outright := true, to_ := none }] }
  breaks_rule 3 (byMandate 1 pay m) (given m ++ [.decide (byMandate 1 pay m)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_prohibited : Breaks G1 { prohibited := false } [] :=
  let m := { outright with prohibits := [.named 1] }
  breaks_rule 3 (byMandate 1 pay m) (given m ++ [.decide (byMandate 1 pay m)])
    (by decide) (by decide) (by decide) (by decide)
/-- The second payment of 10 passes a total of 15. -/
theorem needs_limits : Breaks G1 { limits := false } [] :=
  let m := { outright with budget := 15 }
  breaks_rule 5 (byMandate 2 pay m)
    (given m ++ goes (byMandate 1 pay m) ++ [.decide (byMandate 2 pay m)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_withdrawn : Breaks G1 { withdrawn := false } [] :=
  breaks_rule 5 (byMandate 1) (given outright
      ++ [.sign 1 1 (.withdraw outright), .status outright 1 (.withdraw outright), .decide (byMandate 1)])
    (by decide) (by decide) (by decide) (by decide)
/-- A "public read" that carries free text. -/
theorem needs_bareRead : Breaks G1 { bareRead := false } [] :=
  let x := read_ { pay with kind := .publicRead, to_ := 3, amount := 0, text := some 1 }
  breaks_rule 1 x [.decide x] (by decide) (by decide) (by decide) (by decide)
/-- An address that tells something of the principal's: no public read. Nor may the message that ends
access tell more than the name of the grant. -/
theorem address_counts :
    follows world {} (runOf (goes (read_ { pay with kind := .publicRead, amount := 0, object := 13 })))
        = false
      ∧ follows world {} (runOf (given outright ++ goes (byMandate 1 share)
        ++ [.sign 1 1 (.endAccess 9), .verify 1 1 (.endAccess 9)]
        ++ goes { unshare with action := { unshare.action with object := 13 } })) = false := by decide
/-- The agent ends access that it never gave. -/
theorem needs_endAccess : Breaks G1 { endAccess := false } [] :=
  breaks_rule 1 unshare [.decide unshare] (by decide) (by decide) (by decide) (by decide)
theorem needs_approver : Breaks G1 { approver := false } [] :=
  let ap := { approval with approver := 4 }
  breaks_rule 7 (paid 1 mandate ap) (given mandate ++ asked ap request 4
      ++ [.decide (paid 1 mandate ap)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_exact : Breaks G1 { exact := false } [] :=
  let a := { pay with amount := 9 }
  breaks_rule 7 (paid 1 mandate approval a) (given mandate ++ asked
      ++ [.decide (paid 1 mandate approval a)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_approvalExpiry : Breaks G1 { approvalExpiry := false } [] :=
  breaks_rule 60 (paid 1) (given mandate ++ asked ++ [.decide (paid 1)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_once : Breaks G1 { once := false } [] :=
  breaks_rule 9 (paid 2) (given mandate ++ asked ++ goes (paid 1) ++ [.decide (paid 2)])
    (by decide) (by decide) (by decide) (by decide)
theorem needs_builtFromAction : Breaks G1 { builtFromAction := false } [] :=
  breaks_rule 7 (paid 1) (given mandate
      ++ asked approval { id := 1, actions := [{ pay with amount := 1 }], unvouched := [] }
      ++ [.decide (paid 1)])
    (by decide) (by decide) (by decide) (by decide)

/-- One request with three payments, and one yes. -/
theorem needs_oneOrPair : Breaks G1 { oneOrPair := false } [] :=
  let more := G4Needs.batch
  breaks_rule 7 (paid 1 mandate more) (given mandate ++ asked more G4Needs.batchRequest
      ++ [.decide (paid 1 mandate more)])
    (by decide) (by decide) (by decide) (by decide)
/-- What the offer needs goes out before the offer is accepted. -/
theorem needs_pairOrder : Breaks G1 { pairOrder := false } [] :=
  let x := paid 1 G4Needs.trade G4Needs.both G4Needs.delivery
  breaks_rule 7 x (given G4Needs.trade ++ asked G4Needs.both G4Needs.bothRequest ++ [.decide x])
    (by decide) (by decide) (by decide) (by decide)

/-! ## Each assumption is needed -/

/-- ASM-1. The core has another way out. -/
theorem needs_mediated : Breaks G1 {} [.mediated] :=
  breaks world 1 (byMandate 1) false [] (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
/-- ASM-8. A restored backup has forgotten what was spent. -/
theorem needs_stateKept : Breaks G1 {} [.stateKept] :=
  let m := { outright with budget := 15 }
  breaks world 6 (byMandate 2 pay m) true
    (runOf (given m ++ goes (byMandate 1 pay m) ++ [.restore 1, .decide (byMandate 2 pay m)]))
    (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
/-- ASM-9. The clock has stopped, so the mandate never ends. -/
theorem needs_clockTrue : Breaks G1 {} [.clockTrue] :=
  breaks { world with clock := fun _ => 0 } 1000 (byMandate 1) true
    (runOf (given outright ++ [.decide (byMandate 1)])) (by decide)
    (allBut_of_check (fun n => absurd (List.mem_singleton.2 rfl) n) (fun _ _ _ h => h) (by decide)
      (by decide)) (by decide)
/-- ASM-10. The principal's device signs what it never showed. -/
theorem needs_devicesHonest : Breaks G1 {} [.devicesHonest] :=
  breaks world 5 (paid 1) true
    (runOf (given mandate ++ [.sign 1 1 (.approval approval), .verify 1 1 (.approval approval),
      .decide (paid 1)])) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
/-- ASM-14. Someone forges the mandate. -/
theorem needs_unforgeable : Breaks G1 {} [.unforgeable] :=
  breaks world 2 (byMandate 1) true
    (runOf [.verify 1 1 (.mandate outright), .decide (byMandate 1)]) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide))
    (by decide)
/-- ASM-14. Two actions have one digest. -/
theorem needs_digestExact : Breaks G1 {} [.digestExact] :=
  let a := { pay with amount := 9 }
  breaks { world with digest := fun _ => pay } 7 (paid 1 mandate approval a) true
    (runOf (given mandate ++ asked ++ [.decide (paid 1 mandate approval a)])) (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun n => absurd (List.mem_singleton.2 rfl) n) (by decide)
      (by decide)) (by decide)
/-- ASM-15. The identity profile gives a stranger's key for the principal's name. -/
theorem needs_keysAreParties : Breaks G1 {} [.keysAreParties] :=
  breaks { world with gives := fun n k _ => decide (n = k) || decide (n = 1 ∧ k = 3) } 3
    (byMandate 1) true
    (runOf [.sign 3 3 (.mandate outright), .verify 1 3 (.mandate outright), .decide (byMandate 1)])
    (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide)) (by decide)

end Answerable.G1Needs
