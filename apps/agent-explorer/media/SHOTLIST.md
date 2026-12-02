<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16) -->
# Answerable walkthrough shot list

Use the explorer build that serves Errand at `app/`. Open each hash at the start of its shot. In Explore, `present=1` gives a larger stage and hides Configuration and the Inspector. Move the pointer to the upper-right corner to reveal **Exit presentation** where the directions call for either panel.

## What the site is

Open `#/home?present=1`. Show the title and the evidence strip, then scroll to **What this site is** and click **Step through a real run**.

“Answerable is a design for agents that act for people and can explain what they did. This explorer replays runs from a reference agent: the people and organisations are fictional, and both sides use the same code.”

## The two gates

Open `#/architecture?select=inbound-gate&present=1`. Show the inbound gate beside the core, then click the outbound gate in the diagram.

“The inbound gate checks what the agent receives before handing it to the part that thinks. That part can suggest an action, and the outbound gate decides whether it can go ahead.”

## A mortgage request and Sam’s phone

Open `#/explore?scenario=mortgage-main&config=baseline&step=2&seq=2&level=checks&present=1`. Select **Phone** if the **Messages** view is showing, pause on Sam’s chat, and click **Next** to show the next event.

“Sam asks for a mortgage decision in principle, and we can see the request on Sam’s phone. The chat starts the task, and the signed mandate sets what the agent may do.”

## The lender asks for more

Open `#/explore?scenario=mortgage-main&config=baseline&step=5&seq=115&level=checks&present=1` to show North Bank’s request. Cut to `#/explore?scenario=mortgage-main&config=baseline&step=7&seq=129&level=checks&present=1`. Pause on the authority check, then click **Next** for Harbour Bank’s decision to hold the request.

“North Bank asks for evidence for the mortgage. Before Harbour Bank will release a balance statement, it asks Sam’s agent for stronger proof that Sam approved the request.”

## Asking Sam

Open `#/explore?scenario=mortgage-main&config=baseline&step=11&seq=221&level=checks&present=1`. Show the approval on the phone, open **Why am I being asked?**, then click **Next** to show Sam’s recorded answer.

“Sam’s agent asks before sharing the statements with the lender. Sam can see who will receive them and why, and the signed answer applies to this exact action.”

## RDF at a gate

Open `#/explore?scenario=mortgage-main&config=baseline&step=10&seq=195&level=checks&present=1`. Click **Exit presentation**. Under **The rule as policy** in the Inspector, click **Open side by side** and show the JSON-LD and Turtle panes.

“The bank sets rules on how its statement may be used, including who can receive it and when it must be deleted. The linked view shows the same policy in two RDF formats that computers can read.”

## Payment as a contract

Open `#/explore?scenario=mortgage-main&config=baseline&step=30&seq=483&level=checks&present=1`. Show the amount check and click **Next** for the payee check. Keep the **Payment, settled by** row in frame.

“Sam has agreed to pay for a valuation. Before sending the order, the gate checks the amount and payee against that agreement.”

## Swap one layer

Open `#/explore?scenario=mortgage-main&config=baseline&step=6&seq=125&level=checks&present=1`. Click **Exit presentation**, open **Configuration** if needed, then choose **Email** under **Transport**. Show the selected transport and the timeline.

“Here the same mortgage journey is carried over email. The explorer switches to the recorded email run and marks the steps that differ from the baseline.”

## A refused replay

Open `#/explore?scenario=mortgage-replay&config=baseline&step=7&seq=61&level=checks&present=1`. Show the failed integrity check and click **Next** for the refusal.

“The lender sees a message ID it has seen before, this time with different content. The inbound gate refuses the message before the core sees it.”

## The principal stops the agent

Open `#/explore?scenario=mortgage-stopped&config=baseline&step=12&seq=89&level=checks&present=1`. Show Sam’s stop on the stage, then select the last timeline tick of step 13 to show the outbound gate’s decision.

“When Sam tells the agent to stop, pending and unused approvals are cancelled. The outbound gate blocks the next attempt to accept the offer.”

## Conformance

Open `#/conformance?present=1`. Show **Required scenarios for baseline/0.1**, then click **Explore mortgage-replay** in the coverage table.

“Conformance lists the scenarios the baseline requires and links to the runs for which there is a trace. The evidence here comes from both sides running the same reference code.”

## Starting from email and the footer

Open `#/start?present=1`. Show the example email, its footer and the signed attachment, then click **Step through an agent writing to a business that has only email**.

“Someone receiving an email from an agent can read it and reply as usual. The footer explains the signed copy and what an agent on the receiving side could check.”

## Get an agent

Open `#/get-an-agent?present=1`. Show both routes, then click **Step through a run over MCP** in Route 1.

“One route adds the gates to an assistant you already use, and the other is to use a hosted agent. Today the adapter is available as source and Errand shows what the hosted route could feel like.”

## Errand and its session in the explorer

Open `#/get-an-agent?present=1`. Click **Open the Errand demo**, then choose **Find me running sneakers under $25** in Chat. Once the search finishes, click **Activity** and **Open in the explorer**. Show the opened trace beside the **Open a trace file** control, then step through its events with **Next**.

“Errand lets us try a task in the browser with fictional shops and money. We can open this session in the explorer and see the chat and the checks behind it.”
