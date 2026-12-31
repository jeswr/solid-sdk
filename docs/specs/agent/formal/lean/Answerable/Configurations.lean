-- AUTHORED-BY Claude Opus 5.6
import Answerable.Generated.Configurations
import Answerable.Identity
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

A guarantee that a configuration gives needs no theorem of its own here. The general theorem takes the
rules it needs as hypotheses, and `Results.lean` checks that `rulesOf` has them.
-/

namespace Answerable.Configurations
open Generated

/-- The version of a profile that a configuration selects. -/
def version (c : Configuration) (p : Profile) : Option String := (c.selects.find? (·.1 == p)).map (·.2)

/-- The configuration's modeled switch settings. Everything in Core holds under every configuration
(BL-10). The rule on fresh status answers came with version 0.2 of `mandate-signed`. `statusKey` stays on,
although version 0.1 has no designated status key: that restriction isn't modeled. -/
def rulesOf (c : Configuration) : Rules :=
  { statusFresh := !(version c .mandateSigned == some "0.1") }

variable {D : Type} [DecidableEq D] {env : Env D} {run : Run D}

/-! ## `baseline/0.1` -/

theorem baseline_selects : version baseline_0_1 .pinnedKey = some "0.1"
    ∧ version baseline_0_1 .mandateSigned = some "0.1" ∧ version baseline_0_1 .odrlRules = some "0.1"
    ∧ version baseline_0_1 .localLedger = some "0.1" := by decide

section
open G1Needs (outright byMandate)
open G7Needs (finalPay)

/-- One entry: key 1 is the principal's. -/
def onePin : List Pin := [⟨1, 1, 0, 1000⟩]
def baselineWorld : Env Action := { world with gives := pinned onePin [] }

/-- Version 0.1 of `mandate-signed` has no status key, so the principal signs status answers. -/
def noStatusKey : Mandate := { outright with statusKey := none }
def last : Act Action := byMandate 1 finalPay noStatusKey

/-- The principal signs an answer, and then withdraws the mandate. Whoever hosts the status serves the
old answer, which hasn't expired. The agent proposes a payment only then, and it goes out. -/
def oldAnswer : Run Action := runOf (given noStatusKey ++ [.sign 1 1 (.inForce noStatusKey 2 50),
  .sign 1 1 (.withdraw noStatusKey), .propose 1 finalPay,
  .status noStatusKey 1 (.inForce noStatusKey 2 50), .decide last, .act last true])

theorem old_answer_breaks (env : Env Action) (_principal : env.principal = 1)
    (_clock : env.clock = id) : ¬ G7Withdrawn env oldAnswer := fun g => by
  exact absurd ((g oldAnswer.tail 7 last true noStatusKey 3 1 1 (List.suffix_refl _) rfl rfl
    (statusKeyOk_iff.1 (by decide)) (by decide)).2 4 finalPay (by decide)) (by decide)

/-- **The baseline doesn't refuse on an older status answer (G-7).** Every assumption holds, the entries are right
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

/-! ## `public-read/0.1`: the agent that asks

It acts on no one's behalf and presents no mandate, so every action is a public read. -/

theorem publicRead_selects : version publicRead_0_1 .anonymous = some "0.1"
    ∧ version publicRead_0_1 .byQuery = some "0.1" := by decide

def OnlyAsks (run : Run D) : Prop :=
  ∀ t x b, (⟨t, .act x b⟩ : Entry D) ∈ run → x.basis = .publicRead

/-- **An agent that only asks takes no other action**, with no assumption about keys: whatever goes out is
marked as a public read, has no items, no text and no amount, and tells nothing of the principal's by its
object. This is about an abstract read. The
exchange itself isn't modelled, and the versions that `public-read/0.1` selects can't carry it yet
(BL-14 and `22-baseline-threat-model.md`, section 5). -/
theorem asker_only_reads (f : follows env (rulesOf publicRead_0_1) run = true) (a1 : Mediated run)
    (o : OnlyAsks run) {h : Run D} {t : Time} {x : Act D} {b : Bool}
    (oc : Occurs run h ⟨t, .act x b⟩) : x.action.kind = .publicRead ∧ x.action.bare = true
      ∧ env.plain x.action.object = true := by
  obtain rfl := a1 t x b oc.mem
  have c := act_checked f oc
  simp only [actOk, o t x true oc.mem, rulesOf, req_true, Bool.and_eq_true, decide_eq_true_eq] at c
  exact ⟨c.2.1.2.1.1, c.2.1.2.1.2, c.2.1.2.2⟩

theorem asker_not_vacuous :
    let run := runOf (G4Needs.goes (G1Needs.read_))
    follows world (rulesOf publicRead_0_1) run = true ∧ Mediated run ∧ OnlyAsks run
      ∧ ∃ h t, Occurs run h ⟨t, .act (G1Needs.read_) true⟩ := by
  have all : (runOf (G4Needs.goes (G1Needs.read_))).all (fun e => match e.ev with
      | .act x b => decide (x.basis = .publicRead) && b | _ => true) = true := by decide
  refine ⟨by decide, ?_, ?_, _, 1, List.suffix_refl _⟩
  · intro t x b m; exact (by simpa using List.all_eq_true.1 all _ m : _ ∧ _).2
  · intro t x b m; exact (by simpa using List.all_eq_true.1 all _ m : _ ∧ _).1

/-! ## `entry-email/0.1`

`email-endpoint` names a mailbox, and asks for separate evidence of who controls it and for what. When
that evidence is right about whose key it is, `KeysAreParties` holds, and the general theorems apply. -/

theorem entryEmail_selects : version entryEmail_0_1 .emailEndpoint = some "0.1"
    ∧ version entryEmail_0_1 .humanApproval = some "0.1" := by decide

/-- **The mailbox alone isn't enough.** This is no run of an agent that asks for the separate evidence. It
shows why the profile asks for it: an agent that takes control of the mailbox as proof of who signs is
misled when the mailbox is passed on. -/
theorem mailbox_alone_misleads :
    ∃ w, TH4.onTheWeb.gives = resolved w ∧ OwnKeysServed w TH4.taken ∧ ¬ NamesHeld w
      ∧ follows TH4.onTheWeb (rulesOf entryEmail_0_1) TH4.taken = true
      ∧ AllBut [.keysAreParties] TH4.onTheWeb TH4.taken ∧ ¬ G1 TH4.onTheWeb TH4.taken :=
  have ⟨a, b, c, _, d, e⟩ := TH4.resolved_name_taken_over
  ⟨TH4.lapsed, a, b, c, by decide, d, e⟩

end Answerable.Configurations
