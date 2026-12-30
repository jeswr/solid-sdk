-- AUTHORED-BY Claude Opus 5.6
import Lean
import Answerable.Configurations
import Answerable.G5

/-!
# Holding the results in RDF to the theorems

`Results.lean` is generated from `results.ttl`. It uses the commands defined here, so the build fails
when a result names something that isn't a theorem, or gives other hypotheses than its theorem has.

They compare names. Whether the words of a result say what its theorem says is for a reader.
-/

namespace Answerable
open Lean Elab Command Meta

/-- The hypotheses that `results.ttl` describes one by one. -/
def premises : List Name := [``follows, ``Ordered, ``Mediated, ``MediatedIn, ``StateKept, ``ClockTrue,
  ``RecordKept, ``Unforgeable, ``DigestExact, ``KeysAreParties, ``DevicesHonest, ``StatusHonest,
  ``Collisionless, ``Configurations.OnlyAsks]

/-- The type of a theorem. Fails on anything else. -/
def typeOfTheorem (n : Ident) : CommandElabM Expr := do
  let name ← liftCoreM (realizeGlobalConstNoOverloadWithInfo n)
  let some (.thmInfo t) := (← getEnv).find? name | throwErrorAt n "{name} is not a theorem"
  return t.type

/-- `is_theorem t`: `t` is a theorem. -/
elab "is_theorem " n:ident : command => discard <| typeOfTheorem n

/-- The switch that a hypothesis `R.once = true` is about. -/
def switch? (e : Expr) : Option Name := do
  let (_, l, _) ← e.eq?
  let c ← l.getAppFn.constName?
  guard (c.getPrefix == ``Rules)
  return c

/-- `theorem_premises t [Mediated] rules [once] others 1`: the hypotheses of `t` are these premises, these
switches of `Rules`, and one more. -/
elab "theorem_premises " n:ident " [" ps:ident,* "]" " rules" " [" rs:ident,* "]" " others " k:num :
    command => do
  let type ← typeOfTheorem n
  let (found, rules, others) ← liftTermElabM <| forallTelescope type fun xs _ => do
    let mut found : Array Name := #[]
    let mut rules : Array Name := #[]
    let mut others := 0
    for x in xs do
      let t ← inferType x
      unless ← isProp t do continue
      if let some r := switch? t then rules := rules.push r else
        match premises.filter t.getUsedConstants.contains with
        | [] => others := others + 1
        | named => found := found ++ named
    return (found, rules, others)
  let same (what : String) (has : Array Name) (says : Array Ident) : CommandElabM Unit := do
    let has := (has.toList.map (·.getString!)).mergeSort
    let says := (says.toList.map (·.getId.getString!)).mergeSort
    unless has == says do throwErrorAt n "{n.getId} has the {what} {has}, and the result says {says}"
  same "premises" found ps.getElems
  same "rules" rules rs.getElems
  unless others == k.getNat do
    throwErrorAt n "{n.getId} has {others} other hypotheses, and the result says {k.getNat}"

end Answerable
