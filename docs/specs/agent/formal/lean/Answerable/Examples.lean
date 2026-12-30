-- AUTHORED-BY Claude Opus 5.6
import Answerable.Basic

/-!
# Runs written out, and a way to check what they assume

A guarantee whose hypotheses nobody can meet says nothing, and neither does a rule that makes no
difference. So each guarantee comes with a run that meets every rule and assumption and in which
something happens, and with one run for each rule and each assumption it uses, in which only that
one fails and the guarantee is false. The kernel evaluates these runs (`decide`).
-/

namespace Answerable

/-- The assumptions, as a list that can be gone through. -/
inductive Asm where
  | mediated | mediatedIn | stateKept | clockTrue | recordKept | unforgeable | digestExact
  | keysAreParties | devicesHonest | statusHonest
deriving DecidableEq, Repr

def Asm.all : List Asm := [.mediated, .mediatedIn, .stateKept, .clockTrue, .recordKept,
  .unforgeable, .digestExact, .keysAreParties, .devicesHonest, .statusHonest]

section
variable {D : Type} [DecidableEq D]

def Asm.Holds (env : Env D) (run : Run D) : Asm → Prop
  | .mediated => Mediated run
  | .mediatedIn => MediatedIn run
  | .stateKept => StateKept run
  | .clockTrue => ClockTrue env
  | .recordKept => RecordKept run
  | .unforgeable => Unforgeable run
  | .digestExact => DigestExact env
  | .keysAreParties => KeysAreParties env run
  | .devicesHonest => DevicesHonest run
  | .statusHonest => StatusHonest run

/-- Every assumption holds, except perhaps those in `but`. -/
def AllBut (but : List Asm) (env : Env D) (run : Run D) : Prop :=
  Ordered run ∧ ∀ a, a ∉ but → a.Holds env run

/-- Each event with what happened before it. -/
def hist : Run D → List (Entry D × Run D)
  | [] => []
  | e :: h => (e, h) :: hist h

theorem mem_hist {run h : Run D} {e : Entry D} : Occurs run h e ↔ (e, h) ∈ hist run := by
  induction run with
  | nil => simp [Occurs, hist]
  | cons a as ih =>
    rw [hist, List.mem_cons, ← ih, Occurs, List.suffix_cons_iff, Prod.mk.injEq, List.cons.injEq]
    rfl

def signedIn (h : Run D) (k : Key) (s : Statement D) : Bool :=
  h.any fun e => match e.ev with
    | .sign _ k' s' => decide (k' = k) && decide (s' = s)
    | _ => false

/-- A test for each assumption about a run. The two about every time and every action are proved
by hand. -/
def Asm.check (env : Env D) (run : Run D) : Asm → Bool
  | .mediated => run.all fun e => match e.ev with | .act _ g => g | _ => true
  | .mediatedIn => run.all fun e => match e.ev with | .give _ g => g | _ => true
  | .stateKept => run.all fun e => match e.ev with | .restore _ => false | _ => true
  | .recordKept => run.all fun e => match e.ev with | .wipe => false | _ => true
  | .clockTrue => true
  | .digestExact => true
  | .unforgeable => (hist run).all fun (e, h) => match e.ev with
      | .verify _ k s => signedIn h k s
      | .status _ k s => signedIn h k s
      | _ => true
  | .keysAreParties => (hist run).all fun (e, h) => match e.ev with
      | .verify n k _ => !env.gives n k (env.clock e.time) || h.all fun e' => match e'.ev with
          | .sign q k' _ => !decide (k' = k) || decide (q = n)
          | _ => true
      | _ => true
  | .devicesHonest => (hist run).all fun (e, h) => match e.ev with
      | .sign p _ (.approval ap) => !decide (ap.approver = p) || (hist h).any fun (e₂, g) =>
          match e₂.ev with
          | .display p' r => decide (p' = p) && decide (r.id = ap.request)
              && decide (ap.relies = r.unvouched)
              && g.any fun e₁ => decide (e₁.ev = .ask p r ap.covers)
          | _ => false
      | _ => true
  | .statusHonest => (hist run).all fun (e', h') => match e'.ev with
      | .status m k (.inForce i made exp) => !statusKeyOk h' m k || (hist run).all fun (e, h) =>
          match e.ev with
          | .sign _ k' s => !(decide (k' = k) && decide (s = .inForce i made exp))
              || decide (made ≤ e.time) && h.all fun e₀ => match e₀.ev with
                  | .sign _ k₀ s₀ => !(statusKeyOk run m k₀ && decide (s₀ = .withdraw i))
                  | _ => true
          | _ => true
      | _ => true

theorem signedIn_sound {h : Run D} {k : Key} {s : Statement D} (c : signedIn h k s = true) :
    ∃ t q, (⟨t, .sign q k s⟩ : Entry D) ∈ h := by
  obtain ⟨⟨t, ev⟩, m, p⟩ := List.any_eq_true.1 c
  cases ev <;> simp at p
  obtain ⟨rfl, rfl⟩ := p
  exact ⟨t, _, m⟩

theorem Asm.check_sound {env : Env D} {run : Run D} (a : Asm)
    (hc : a = .clockTrue → ClockTrue env) (hd : a = .digestExact → DigestExact env)
    (c : a.check env run = true) : a.Holds env run := by
  cases a with
  | mediated => intro t x g m; simpa using List.all_eq_true.1 c _ m
  | mediatedIn => intro t x g m; simpa using List.all_eq_true.1 c _ m
  | stateKept => intro t n m; simpa using List.all_eq_true.1 c _ m
  | recordKept => intro t m; simpa using List.all_eq_true.1 c _ m
  | clockTrue => exact hc rfl
  | digestExact => exact hd rfl
  | unforgeable =>
    rintro h t k s (⟨n, o⟩ | ⟨n, o⟩)
    · exact signedIn_sound (by simpa using List.all_eq_true.1 c _ (mem_hist.1 o))
    · exact signedIn_sound (by simpa using List.all_eq_true.1 c _ (mem_hist.1 o))
  | keysAreParties =>
    intro h t n k s o g t' q s' m
    have := List.all_eq_true.1 c _ (mem_hist.1 o)
    simp only [g, Bool.not_true, Bool.false_or] at this
    simpa using List.all_eq_true.1 this _ m
  | devicesHonest =>
    intro h t p k ap o e
    have := List.all_eq_true.1 c _ (mem_hist.1 o)
    simp only [e, decide_true, Bool.not_true, Bool.false_or] at this
    obtain ⟨⟨⟨t₂, e₂⟩, g⟩, m₂, p₂⟩ := List.any_eq_true.1 this
    cases e₂ <;> simp only [Bool.false_eq_true] at p₂
    simp only [Bool.and_eq_true, decide_eq_true_eq] at p₂
    obtain ⟨⟨⟨rfl, i⟩, u⟩, p₁⟩ := p₂
    obtain ⟨⟨t₁, e₁⟩, m₁, p₁⟩ := List.any_eq_true.1 p₁
    obtain rfl := of_decide_eq_true p₁
    exact ⟨g, t₁, t₂, _, mem_hist.2 m₂, m₁, i, u⟩
  | statusHonest =>
    intro h t m k made exp h' t' o' sk q o
    have := List.all_eq_true.1 c _ (mem_hist.1 o')
    simp only [statusKeyOk_iff.2 sk, Bool.not_true, Bool.false_or] at this
    have := List.all_eq_true.1 this _ (mem_hist.1 o)
    simp only [decide_true, Bool.and_self, Bool.not_true, Bool.false_or, Bool.and_eq_true,
      decide_eq_true_eq] at this
    refine ⟨this.1, fun t₀ q₀ k₀ sk₀ m₀ => ?_⟩
    simpa [statusKeyOk_iff.2 sk₀] using List.all_eq_true.1 this.2 _ m₀

/-- The assumptions of a run that is written out, by evaluation. -/
theorem allBut_of_check {but : List Asm} {env : Env D} {run : Run D}
    (hc : Asm.clockTrue ∉ but → ClockTrue env) (hd : Asm.digestExact ∉ but → DigestExact env)
    (ho : (hist run).all (fun (e, h) => h.all fun e' => decide (e'.time ≤ e.time)) = true)
    (c : Asm.all.all (fun a => but.contains a || a.check env run) = true) :
    AllBut but env run := by
  constructor
  · clear c hc hd
    induction run with
    | nil => exact .nil
    | cons a as ih =>
      simp only [hist, List.all_cons, Bool.and_eq_true] at ho
      exact List.pairwise_cons.2 ⟨fun x hx => by simpa using List.all_eq_true.1 ho.1 x hx, ih ho.2⟩
  · intro a na
    have := List.all_eq_true.1 c a (by cases a <;> simp [Asm.all])
    refine a.check_sound (fun e => hc (e ▸ na)) (fun e => hd (e ▸ na)) ?_
    simpa [na] using this

end

/-! ## A small world

Party 1 is the principal, 2 the agent, 3 a stranger, 4 a second person. The key of a party has the
party's number, and an action is its own digest. -/

def world : Env Action where
  self := 2
  principal := 1
  digest := id
  clock := id
  gives n k _ := decide (n = k)
  accepts n _ s _ := decide (n = 5) && decide (s ≠ 3)
  needs a := if a.object = 8 then [(1, 4)] else []
  recipientOk n _ := decide (n ≠ 3)
  plain o := decide (o ≠ 13)
  maxAge _ := 10
  canKeep ds := !ds.contains 99
  mayRely k := decide (k = 7)

theorem world_clock : ClockTrue world := fun _ => rfl
theorem world_digest : DigestExact world := fun _ _ h => h

/-- A run from its events, oldest first. The n-th event happens at time n. -/
def runOf (es : List (Event Action)) : Run Action :=
  (es.zipIdx.map fun (e, t) => ⟨t, e⟩).reverse

/-- Pays 10 to party 5 for order 7. -/
def pay : Action :=
  { kind := .named 1, to_ := 5, object := 7, amount := 10, purpose := 1, items := [], text := none,
    rests := [], lasting := false }

/-- A grant for exactly that payment, with approval by the principal. -/
def grantPay : Grant :=
  { kind := .named 1, to_ := some 5, object := some 7, maxAmount := some 10, purpose := some 1,
    outright := false, approvers := [1] }

def mandate : Mandate :=
  { id := 1, principal := 1, agent := 2, grants := [grantPay], prohibits := [], starts := 0,
    ends := 1000, budget := 100, statusKey := some 6 }

/-- The principal signs a mandate and the gate verifies it. -/
def given (m : Mandate) : List (Event Action) := [.sign 1 1 (.mandate m), .verify 1 1 (.mandate m)]

/-- `run` follows every rule that `R` leaves on, meets every assumption outside `but`, and the
guarantee `G` is false for it. -/
def Breaks (G : Env Action → Run Action → Prop) (R : Rules) (but : List Asm) : Prop :=
  ∃ env run, follows env R run = true ∧ AllBut but env run ∧ ¬ G env run

end Answerable
