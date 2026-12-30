-- AUTHORED-BY Claude Opus 5.6
import Lean
import Answerable.G5

/-!
# Holding the results in RDF to the theorems

`Results.lean` is generated from `results.ttl`. It uses the two commands defined here, so the build
fails when a result names something that isn't a theorem, or lists other assumptions than its theorem
has.
-/

namespace Answerable
open Lean Elab Command

/-- The assumptions of `07-threat-model.md`, section 5.1, that each hypothesis stands for. A key that is
used by its party alone takes the party's care for it (ASM-10, ASM-11) and the right name (ASM-15). -/
def standsFor : List (Name × List Nat) := [
  (``Mediated, [1]), (``MediatedIn, [1]), (``follows, [2, 3, 13]), (``StateKept, [8]),
  (``ClockTrue, [9]), (``DevicesHonest, [10, 11]), (``KeysAreParties, [10, 11, 15]),
  (``RecordKept, [12]), (``Unforgeable, [14]), (``DigestExact, [14]), (``Collisionless, [14])]

/-- The type of a theorem. Fails on anything else. -/
def typeOfTheorem (n : Ident) : CommandElabM Expr := do
  let name ← liftCoreM (realizeGlobalConstNoOverloadWithInfo n)
  let some (.thmInfo t) := (← getEnv).find? name | throwErrorAt n "{name} is not a theorem"
  return t.type

/-- `is_theorem t`: `t` is a theorem. -/
elab "is_theorem " n:ident : command => discard <| typeOfTheorem n

/-- `theorem_assumes t [1, 8]`: the hypotheses of `t` stand for ASM-1 and ASM-8, and for no other
assumption. -/
elab "theorem_assumes " n:ident " [" ns:num,* "]" : command => do
  let type ← typeOfTheorem n
  let used := type.getUsedConstants
  let has := (standsFor.filter (used.contains ·.1)).flatMap (·.2) |>.eraseDups |>.mergeSort
  let says := ns.getElems.toList.map (·.getNat) |>.mergeSort
  unless has == says do throwErrorAt n "{n.getId} assumes {has}, and the result says {says}"

end Answerable
