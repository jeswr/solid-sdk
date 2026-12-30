<!-- AUTHORED-BY Claude Opus 5.6 -->
# Figures of the specifications

Each figure is drawn from a flow in RDF. A figure adds words, icons, colors and places. It cannot add
an arrow: every arrow is a statement that the flow makes, and the tool refuses a figure that breaks a
clause. The terms are in [`terms.ttl`](terms.ttl), and the drawings are in [`drawn/`](drawn/).

| Figure | What it shows |
|---|---|
| [`approval`](drawn/approval.md) | An approval covers one exact action |
| [`request-with-evidence`](drawn/request-with-evidence.md) | A request brings its evidence |
| [`offer-and-acceptance`](drawn/offer-and-acceptance.md) | An offer becomes an agreement |
| [`withdrawal`](drawn/withdrawal.md) | An offer is withdrawn before it is accepted |
| [`asking-for-more`](drawn/asking-for-more.md) | A refusal says what would be enough |
| [`mortgage-application`](drawn/mortgage-application.md) | How one signed mortgage application fits together |
| [`mortgage-acceptance`](drawn/mortgage-acceptance.md) | How an approval becomes a binding acceptance |
| [`key-change`](drawn/key-change.md) | What a change of key does to a mandate, under the published and the proposed rule |
| [`stolen-key`](drawn/stolen-key.md) | What happens when somebody else has a key, under both rules |

For each figure the tool writes a drawing that follows the reader's light or dark theme, one for
print, and a page with the caption, the figure in words, and what the figure leaves out.

## Making a figure

1. Describe the flow, or use one from [`../flows/`](../flows/): who takes part, which keys they hold,
   what they sign, and the steps in order.
2. Write a file `<name>.ttl` here with an `ans:Figure`. With `ans:drawsMessage` it shows everything
   that comes together in one message, and each thing needs a place. Without it, the figure shows the
   steps in order and places them itself.
3. Run `pnpm --filter @jeswr/answerable-spec write figures`. A fault names the clause that the flow
   breaks, or what does not fit in the drawing.

A figure with `ans:drawsCases` has no flow. It shows cases of [`../key-change/`](../key-change/), one
in each row, and works out each result again.

`ans:leavesOut` hides an arrow, and the page of the figure says so. `ans:unsettled` draws a dotted
arrow for something that no clause supports, and needs a reason.

## What is checked

- The parts that each kind of message has, and which document can travel in which part.
- Who signs: the key belongs to the sender or issuer, whose role may sign that document.
- A mandate comes from the principal of the agent that it names. An approval names exactly the action
  that was asked about, and comes before it.
- The steps can happen in this order, for both sides of each conversation.
- Whoever signs is in the figure, and has a color that no other signer there has.

A flow in this folder can be invented. Then its caption says so. The check covers what the flow states.
It does not show that a company named in it works this way.
