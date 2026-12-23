// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  EmptyState,
  Input,
  LoadingSkeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@jeswr/suite-ui";
import { useEffect, useState } from "react";
import { factKey } from "../lib/knowledge/view-model";
import { useHealth } from "../state/health-context";
import { KnowledgeProvider, useKnowledge } from "../state/knowledge-context";
import { KnowledgeResults, KnowledgeTimeline } from "./knowledge-charts";
import { KnowledgeDetail } from "./knowledge-detail";
import { KnowledgeFacts, KnowledgeNotes } from "./knowledge-facts";
import { KnowledgeOverview } from "./knowledge-overview";

const TABS = ["overview", "timeline", "results", "facts", "notes"] as const;
type Tab = (typeof TABS)[number];
export function KnowledgeView() {
  const { session } = useHealth();
  return (
    <KnowledgeProvider
      key={`${session.mode}:${session.webId}`}
      // Only the mode and WebID: this route skips the boot storage check, so no pod access.
      session={{ mode: session.mode, webId: session.webId }}
    >
      <KnowledgePage />
    </KnowledgeProvider>
  );
}
function KnowledgeFile({ hidden }: { hidden: boolean }) {
  const { owner, setOwner, busy, loading, openFile, applyOwner, hasFile, data } = useKnowledge();
  return (
    <section
      className="hlt-panel hlt-knowledge-file"
      id="hlt-knowledge-file-section"
      aria-labelledby="hlt-knowledge-file-title"
      hidden={hidden}
    >
      <h2 id="hlt-knowledge-file-title">Open a file</h2>
      <p className="hlt-muted" id="hlt-knowledge-file-privacy">
        Look through a knowledge graph an assistant exported. The file is read in this browser and
        never uploaded.
      </p>
      <form
        className="hlt-form"
        onSubmit={(event) => {
          event.preventDefault();
          void applyOwner();
        }}
      >
        <label htmlFor="hlt-knowledge-owner">Owner WebID</label>
        <Input
          id="hlt-knowledge-owner"
          type="url"
          required
          value={owner}
          onChange={(event) => setOwner(event.target.value)}
          disabled={busy || loading}
          autoComplete="off"
          spellCheck={false}
        />
        <p className="hlt-small hlt-muted">
          Use the WebID of the person the file describes. It may be a different account.
        </p>
        {hasFile && (
          <Button type="submit" variant="outline" disabled={busy}>
            Apply owner to open file
          </Button>
        )}
        <label htmlFor="hlt-knowledge-file">Choose a knowledge graph file</label>
        <input
          id="hlt-knowledge-file"
          type="file"
          accept=".trig,.nq,.ttl,application/trig"
          disabled={busy || loading}
          aria-describedby="hlt-knowledge-file-privacy"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void openFile(file);
            event.target.value = "";
          }}
        />
      </form>
      {data?.source === "file" && (
        <p className="hlt-small hlt-muted" role="status">
          {data.skipped?.count ?? 0} nanopublications skipped
          {Object.entries(data.skipped?.reasons ?? {})
            .map(([reason, count]) => ` · ${reason}: ${count}`)
            .join("")}
          .
        </p>
      )}
    </section>
  );
}
function KnowledgePage() {
  const { data, loading, busy, error } = useKnowledge();
  const [tab, setTab] = useState<Tab>("overview");
  const [choosing, setChoosing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const read = () => {
      const next = location.hash.slice(1);
      if (TABS.includes(next as Tab)) setTab(next as Tab);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
    };
  }, []);
  const changeTab = (next: string) => {
    if (!TABS.includes(next as Tab)) return;
    setTab(next as Tab);
    // Only the selected tab enters the URL. Health data stays in React memory.
    history.replaceState(null, "", `#${next}`);
  };
  const fact = data?.view.facts.find((f) => factKey(f) === selected) ?? null;
  return (
    <div className="hlt-page hlt-knowledge">
      <header className="hlt-page-header">
        <div>
          <h1>What your assistant knows</h1>
          <p className="hlt-muted">
            {data?.source === "demo"
              ? "Health facts an assistant drew from conversations, where each came from and how sure it is. You have the final say."
              : data?.source === "file"
                ? "Health facts from the file you opened, where each came from and how sure it is."
                : "Health facts drawn from your conversations, where each came from and how sure it is. You have the final say."}
          </p>
          {data && !loading && (
            <p className="hlt-muted hlt-small" role="status" aria-label="Knowledge data source">
              {data.source === "demo"
                ? "Fictional sample, only in this browser. Changes last for this visit."
                : "Local file, only open in this browser. It can't be changed here."}
              {data.source === "file" && (
                <span className="hlt-knowledge-owner">About: {data.owner}</span>
              )}
            </p>
          )}
        </div>
        <Button
          variant="outline"
          aria-expanded={choosing}
          aria-controls="hlt-knowledge-file-section"
          onClick={() => setChoosing(!choosing)}
        >
          Open a file
        </Button>
      </header>
      <KnowledgeFile hidden={!choosing} />
      {error && (
        <p role="alert" className="hlt-info-note">
          {error}
        </p>
      )}
      {busy && <p role="status">Working in this browser…</p>}
      {loading ? (
        <LoadingSkeleton preset="grid" label="Opening assistant knowledge" />
      ) : !data ? (
        <EmptyState
          title="Nothing to show yet"
          body="Reading assistant knowledge from your pod is coming. Until then you can look through an exported file in this browser."
          primaryAction={<Button onClick={() => setChoosing(true)}>Open a file</Button>}
        />
      ) : (
        <>
          <Tabs value={tab} onValueChange={changeTab} className="hlt-knowledge-tabs">
            <TabsList className="hlt-knowledge-tablist" aria-label="Assistant knowledge views">
              {TABS.map((id) => (
                <TabsTrigger value={id} key={id}>
                  {id[0]?.toUpperCase()}
                  {id.slice(1)}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="overview">
              <KnowledgeOverview
                view={data.view}
                onReview={(label) => {
                  setQuery(label);
                  changeTab("facts");
                }}
              />
            </TabsContent>
            <TabsContent value="timeline">
              <KnowledgeTimeline view={data.view} />
            </TabsContent>
            <TabsContent value="results">
              <KnowledgeResults view={data.view} onSelect={(f) => setSelected(factKey(f))} />
            </TabsContent>
            <TabsContent value="facts">
              <KnowledgeFacts
                view={data.view}
                query={query}
                setQuery={setQuery}
                onSelect={(f) => setSelected(factKey(f))}
              />
            </TabsContent>
            <TabsContent value="notes">
              <KnowledgeNotes view={data.view} onSelect={(f) => setSelected(factKey(f))} />
            </TabsContent>
          </Tabs>
          <KnowledgeDetail
            key={selected}
            fact={fact}
            onClose={() => setSelected(null)}
            onSelect={(f) => setSelected(factKey(f))}
          />
          <p className="hlt-muted hlt-small">
            These reflect what was said in conversations. They are not clinical conclusions.
            {data.view.unrecognised.length > 0 &&
              ` ${data.view.unrecognised.length} records couldn't be read.`}
            {data.view.excludedOtherSubjects > 0 &&
              ` ${data.view.excludedOtherSubjects} about other people were left out.`}
          </p>
        </>
      )}
    </div>
  );
}
