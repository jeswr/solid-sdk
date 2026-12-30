-- AUTHORED-BY Claude Opus 5.6
import Lean

/-! Prints every theorem of the modules named on the command line, with the axioms it rests on, and
fails on any axiom beyond Lean's own three. A `sorry` and a `native_decide` each show up as an axiom.
Run it through `check.sh`. -/

open Lean

/-- Lemmas that Lean makes for each structure and inductive type. Checked, and not printed. -/
def routine (n : Name) : Bool :=
  n.isInternalDetail || [`inj, `injEq, `sizeOf_spec, `congr_simp, `eq_def, `ofNat_ctorIdx].any (·.isSuffixOf n)

def allowed : List Name := [``propext, ``Classical.choice, ``Quot.sound]

def main (args : List String) : IO UInt32 := do
  initSearchPath (← findSysroot)
  let mods := args.map String.toName
  let env ← importModules (mods.map fun m => { module := m }).toArray {}
  let mut names : Array Name := #[]
  for (n, c) in env.constants.map₁.toList do
    let some i := env.getModuleIdxFor? n | continue
    if mods.contains env.header.moduleNames[i.toNat]! then
      match c with
      | .thmInfo _ | .axiomInfo _ => names := names.push n
      | _ => pure ()
  let mut bad := 0
  let mut shown := 0
  for n in names.qsort (·.toString < ·.toString) do
    let (axs, _) ← (Array.toList <$> collectAxioms n : CoreM _).toIO
      { fileName := "", fileMap := default } { env }
    let ok := axs.all fun a => allowed.contains a
    unless ok do bad := bad + 1
    if !routine n then shown := shown + 1
    if !routine n || !ok then IO.println s!"{if ok then "ok  " else "BAD "}{n} {axs}"
  IO.println s!"{shown} theorems, {bad} with an axiom that isn't allowed"
  return if shown == 0 || bad > 0 then 1 else 0
