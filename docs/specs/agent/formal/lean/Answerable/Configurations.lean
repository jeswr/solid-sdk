-- AUTHORED-BY Claude Opus 5.6
import Answerable.Generated.Configurations
import Answerable.Identity
import Answerable.G2
import Answerable.G3
import Answerable.G5
import Answerable.G6
import Answerable.G7Needs

/-!
# The guarantees under each published configuration

A configuration selects a version of a profile for each layer. Two of those choices change what the
model can prove:

* the identity profile decides how ASM-15 is met (`Identity.lean`);
* version 0.1 of `mandate-signed` has no rule that makes a status answer say when it was made, so an
  agent under it doesn't meet AU-7a (`22-baseline-threat-model.md`, section 1 and TH-7).

The selection comes from the RDF. A theorem below fails to build when a configuration there selects
another profile or version than the one it is about.
-/

namespace Answerable.Configurations
open Generated

/-- The version of a profile that a configuration selects. -/
def version (c : Configuration) (p : Profile) : Option String := (c.selects.find? (·.1 == p)).map (·.2)

/-- The rules that an agent under this configuration is bound by. Everything in Core holds under every
configuration (BL-10). The rule on fresh status answers came with version 0.2 of `mandate-signed`. -/
def rulesOf (c : Configuration) : Rules :=
  { statusFresh := !(version c .mandateSigned == some "0.1") }

variable {D : Type} [DecidableEq D] {env : Env D} {run : Run D}

/-- The assumptions that don't depend on the configuration. -/
abbrev Trusted (env : Env D) (run : Run D) : Prop := AllBut [.keysAreParties, .statusHonest] env run

/-- The guarantees that a configuration gives when its identity profile meets ASM-15. -/
structure Guaranteed (env : Env D) (run : Run D) : Prop where
  g1 : G1 env run
  g2 : G2Items env run ∧ G2Text env run
  g3 : G3Content env run ∧ G3Support env run
  g4 : G4 env run
  g5 : G5First env run
  g6 : G6Author env run
  g7 : G7Stop env run

theorem guaranteed {b : Bool} (f : follows env { statusFresh := b } run = true) (w : Trusted env run)
    (k : KeysAreParties env run) : Guaranteed env run := by
  have a1 : Mediated run := w.2 .mediated (by decide)
  have a1' : MediatedIn run := w.2 .mediatedIn (by decide)
  have a8 : StateKept run := w.2 .stateKept (by decide)
  have a9 : ClockTrue env := w.2 .clockTrue (by decide)
  have a10 : DevicesHonest run := w.2 .devicesHonest (by decide)
  have a12 : RecordKept run := w.2 .recordKept (by decide)
  have a14 : Unforgeable run := w.2 .unforgeable (by decide)
  have a14' : DigestExact env := w.2 .digestExact (by decide)
  exact {
    g1 := g1_authorized_actions_only f rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl a1 a8 a9
      a10 a14 a14' k
    g2 := ⟨g2_items f rfl rfl rfl rfl rfl rfl a1 a8, g2_text f rfl rfl rfl rfl a1 a1' a8⟩
    g3 := ⟨g3_content f rfl rfl rfl rfl rfl a1' a14 k,
      g3_support f rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl rfl a1 a8 a9 a10 a14 a14' k⟩
    g4 := g4_exact_approval f rfl rfl rfl rfl rfl rfl rfl a8 a9 a10 a14 a14' k
    g5 := g5_recorded_first f rfl a1 a12
    g6 := g6_author f rfl a14 k
    g7 := g7_stop f rfl rfl rfl a1 a8 a9 a14 k }

/-! ## `baseline/0.1` -/

theorem baseline_selects : version baseline_0_1 .pinnedKey = some "0.1"
    ∧ version baseline_0_1 .mandateSigned = some "0.1" ∧ version baseline_0_1 .odrlRules = some "0.1"
    ∧ version baseline_0_1 .localLedger = some "0.1" := by decide

/-- **The baseline** gives every guarantee that is modelled, except the second half of G-7, when each
entry of the principal's list and of the registers is right about whose key it is. -/
theorem baseline {pins : List Pin} {blocked : List Key} (e : env.gives = pinned pins blocked)
    (f : follows env (rulesOf baseline_0_1) run = true) (w : Trusted env run) (r : PinsRight pins run) :
    Guaranteed env run := guaranteed f w (pinned_gives_keys e r)

section
open G1Needs (outright byMandate)
open G7Needs (finalPay withdraws)

/-- One entry: key 1 is the principal's. -/
def onePin : List Pin := [⟨1, 1, 0, 1000⟩]
def baselineWorld : Env Action := { world with gives := pinned onePin [] }

/-- Version 0.1 of `mandate-signed` has no status key, so the principal signs status answers. -/
def noStatusKey : Mandate := { outright with statusKey := none }
def last : Act Action := byMandate 1 finalPay noStatusKey

/-- The principal signs an answer, and then withdraws the mandate. Whoever hosts the status serves the
old answer, which hasn't expired. The agent proposes a payment only then, and it goes out. -/
def oldAnswer : Run Action := runOf (given noStatusKey ++ [.sign 1 1 (.inForce 1 2 50), withdraws,
  .propose finalPay, .status noStatusKey 1 (.inForce 1 2 50), .decide last, .act last true])

theorem old_answer_breaks (env : Env Action) (_principal : env.principal = 1)
    (_clock : env.clock = id) : ¬ G7Withdrawn env oldAnswer := fun g => by
  obtain ⟨tb, hp, le⟩ := g oldAnswer.tail 7 last true noStatusKey 3 1 (List.suffix_refl _) rfl rfl
    (by decide)
  have : oldAnswer.tail.all (fun e => !decide (e.ev = .propose finalPay) || decide (3 < e.time)) = true := by
    decide
  have := List.all_eq_true.1 this _ hp
  simp at this
  exact absurd le (Nat.not_le.2 (this.resolve_left (· rfl)))

/-- **The baseline doesn't give the second half of G-7.** Every assumption holds, the entries are right
and the agent follows version 0.1, and an action with lasting effect still goes out whose decision
began after the withdrawal. `22-baseline-threat-model.md` says so in prose (TH-7). -/
theorem baseline_withdrawal_refuted :
    baselineWorld.gives = pinned onePin [] ∧ PinsRight onePin oldAnswer
      ∧ follows baselineWorld (rulesOf baseline_0_1) oldAnswer = true ∧ AllBut [] baselineWorld oldAnswer
      ∧ ¬ G7Withdrawn baselineWorld oldAnswer := by
  refine ⟨rfl, ?_, by decide,
    allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide),
    old_answer_breaks _ rfl rfl⟩
  intro p hp t q s m
  obtain rfl : p = ⟨1, 1, 0, 1000⟩ := by simpa [onePin] using hp
  have : oldAnswer.all (fun e => match e.ev with | .sign q _ _ => decide (q = 1) | _ => true) = true := by
    decide
  simpa using List.all_eq_true.1 this _ m

end

/-- With version 0.2 of `mandate-signed` the second half holds as well, when whoever signs status
answers is honest. No published configuration selects that version yet. -/
theorem withdrawal_with_fresh_status (f : follows env {} run = true) (w : Trusted env run)
    (s : StatusHonest run) : G7Withdrawn env run :=
  g7_withdrawal f rfl w.1 (w.2 .mediated (by decide)) (w.2 .clockTrue (by decide))
    (w.2 .unforgeable (by decide)) s

/-! ## `public-read/0.1`: the agent that asks

It acts on no one's behalf and presents no mandate, so every action is a public read. -/

theorem publicRead_selects : version publicRead_0_1 .anonymous = some "0.1"
    ∧ version publicRead_0_1 .byQuery = some "0.1" := by decide

def OnlyAsks (run : Run D) : Prop :=
  ∀ t x b, (⟨t, .act x b⟩ : Entry D) ∈ run → x.basis = .publicRead

/-- **A public read** gives G-1, G-2, G-4, both halves of G-7 and the first sentence of G-5 with no
assumption about keys. G-4 and the second half of G-7 hold because nothing rests on an approval or on
a mandate. -/
theorem publicRead (f : follows env (rulesOf publicRead_0_1) run = true) (w : Trusted env run)
    (o : OnlyAsks run) : G1 env run ∧ (G2Items env run ∧ G2Text env run) ∧ G4 env run
      ∧ G5First env run ∧ G7Stop env run ∧ G7Withdrawn env run := by
  have a1 : Mediated run := w.2 .mediated (by decide)
  have a8 : StateKept run := w.2 .stateKept (by decide)
  have f : follows env { statusFresh := false } run = true := f
  refine ⟨?_, ⟨g2_items f rfl rfl rfl rfl rfl rfl a1 a8,
    g2_text f rfl rfl rfl rfl a1 (w.2 .mediatedIn (by decide)) a8⟩, ?_,
    g5_recorded_first f rfl a1 (w.2 .recordKept (by decide)), ?_, ?_⟩
  · intro h t x b oc
    obtain rfl := a1 t x b oc.mem
    have c := act_checked f oc
    simp only [actOk, o t x true oc.mem, req_true, Bool.and_eq_true, decide_eq_true_eq] at c
    exact .inr (.inr (.inl c.2.1.2))
  · intro h t x m ap oc hb
    simp [o t x true oc.mem] at hb
  · rintro h t x b oc ⟨t', k, hs⟩
    obtain rfl := a1 t x b oc.mem
    have c := act_checked f oc
    have s : verified (mem h) env.principal .stop = true :=
      verified_iff.2 ⟨t', k, (mem_mem_iff (a8.sub oc.suffix)).2 ⟨hs, rfl⟩⟩
    simp [actOk, o t x true oc.mem, s] at c
  · intro h t x b m tw kw oc hb
    simp [o t x b oc.mem, Basis.under] at hb

/-- What it takes from an answer (G-3, G-6) rests on the key of the service that answers, which the asker
has pinned or found through the register chain (BL-14). -/
theorem publicRead_answers (f : follows env (rulesOf publicRead_0_1) run = true) (w : Trusted env run)
    (k : KeysAreParties env run) : (G3Content env run ∧ G3Support env run) ∧ G6Author env run :=
  ⟨(guaranteed f w k).g3, (guaranteed f w k).g6⟩

theorem publicRead_not_vacuous :
    let run := runOf (G4Needs.goes (G1Needs.read_))
    follows world (rulesOf publicRead_0_1) run = true ∧ AllBut [] world run ∧ OnlyAsks run
      ∧ run ≠ [] := by
  refine ⟨by decide, allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide)
    (by decide), ?_, by decide⟩
  intro t x b m
  have : (runOf (G4Needs.goes (G1Needs.read_))).all (fun e => match e.ev with
      | .act x _ => decide (x.basis = .publicRead) | _ => true) = true := by decide
  simpa using List.all_eq_true.1 this _ m

/-! ## `entry-email/0.1` -/

theorem entryEmail_selects : version entryEmail_0_1 .emailEndpoint = some "0.1"
    ∧ version entryEmail_0_1 .mandateSigned = some "0.1"
    ∧ version entryEmail_0_1 .humanApproval = some "0.1" := by decide

/-- **Entry by email** gives the guarantees under a further assumption: each mailbox is controlled by
the party that it names, and by nobody else. The profile asks for separate evidence of that. G-2 isn't
claimed: under `human-approval` a person decides on terms, which the model doesn't have. -/
theorem entryEmail {w : Web} (e : env.gives = resolved w)
    (f : follows env (rulesOf entryEmail_0_1) run = true) (t : Trusted env run)
    (o : OwnKeysServed w run) (held : NamesHeld w) :
    G1 env run ∧ (G3Content env run ∧ G3Support env run) ∧ G4 env run ∧ G5First env run
      ∧ G6Author env run ∧ G7Stop env run :=
  have g := guaranteed f t (resolved_gives_keys e o held)
  ⟨g.g1, g.g3, g.g4, g.g5, g.g6, g.g7⟩

/-- **Without that assumption it doesn't.** A mailbox is passed on, and its new holder signs a mandate in
the name of the old one. -/
theorem entryEmail_mailbox_passed_on :
    ∃ w, TH4.onTheWeb.gives = resolved w ∧ OwnKeysServed w TH4.taken ∧ ¬ NamesHeld w
      ∧ follows TH4.onTheWeb (rulesOf entryEmail_0_1) TH4.taken = true
      ∧ Trusted TH4.onTheWeb TH4.taken ∧ ¬ G1 TH4.onTheWeb TH4.taken :=
  have ⟨a, b, c, _, d, e⟩ := TH4.resolved_name_taken_over
  ⟨TH4.lapsed, a, b, c, by decide, ⟨d.1, fun x hx => d.2 x fun m => hx (by simp_all)⟩, e⟩

/-- Every mailbox stays with its party, and has one key. -/
def steady : Web where
  served _ n := [n]
  controls _ n := n
def emailWorld : Env Action := { world with gives := resolved steady }

/-- A run that meets every hypothesis of `entryEmail`, and in which a payment goes out. -/
def emailPays : Run Action := runOf (given G1Needs.outright ++ G4Needs.goes (G1Needs.byMandate 1))

theorem steady_serves_own_keys : OwnKeysServed steady emailPays := by
  intro t n k hk t' q s m
  have : emailPays.all (fun e => match e.ev with | .sign q k _ => decide (q = k) | _ => true) = true := by
    decide
  have own : q = k := by simpa using List.all_eq_true.1 this _ m
  simp only [steady, List.mem_singleton] at hk
  simp [steady, own, hk]

theorem entryEmail_not_vacuous :
    emailWorld.gives = resolved steady ∧ OwnKeysServed steady emailPays ∧ NamesHeld steady
      ∧ follows emailWorld (rulesOf entryEmail_0_1) emailPays = true ∧ AllBut [] emailWorld emailPays
      ∧ emailPays.any (fun e => match e.ev with | .act _ g => g | _ => false) = true :=
  ⟨rfl, steady_serves_own_keys, fun _ _ => rfl, by decide,
    allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide), by decide⟩

end Answerable.Configurations
