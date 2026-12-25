// AUTHORED-BY Claude Opus 5.6
"use client";
import type { CommentAnchor, DocumentComment } from "@jeswr/solid-docs/comments";
import type { Deck, Slide } from "@jeswr/solid-slides";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChipSearch } from "@/components/chips";
import { OpenSharedLink } from "@/components/open-shared-link";
import type { Unsaved } from "@/shell/lib/unsaved";
import { useOnline } from "@/shell/lib/use-online";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import { CommentsSidebar, type MentionSearch } from "../../docs/components/comments-sidebar";
import { useCommentAuthors } from "../../docs/hooks/use-comment-authors";
import {
  type CommentFilter,
  commentId,
  commentLink,
  filterThreads,
} from "../../docs/lib/editor/comment-navigation";
import { commentError } from "../../docs/lib/model/comments";
import { notifyMentioned } from "../../docs/lib/sharing/comment-access";
import { commentsFolder } from "../lib/data/comment-access";
import { commentedSlide, slideAnchor } from "../lib/slide-comments";
import { useSlides } from "../state/slides-context";
import type { SlideComments } from "./use-slide-comments";

const REFUSED = "You don't have permission to do that with the comments on this presentation.";
const words = (error: unknown) => {
  const status = error instanceof Error && "status" in error ? error.status : undefined;
  return status === 401 || status === 403 ? REFUSED : commentError(error);
};

/** The conversations about a presentation, each on one of its slides. */
export default function CommentsPanel({
  url,
  deck,
  slide,
  comments,
  linked,
  onLinked,
  writing,
  setWriting,
  onSelect,
  onConsent,
  onClose,
}: {
  url: string;
  deck: Deck;
  /** The slide being looked at: a new comment is about this one. */
  slide: Slide | undefined;
  comments: SlideComments;
  /** The conversation the page's address points to. */
  linked: string | undefined;
  /** It has been shown, and needn't be again when the panel is next opened. */
  onLinked: () => void;
  /** The slide a comment is being written about. */
  writing: string | undefined;
  setWriting: (slide: string | undefined) => void;
  onSelect: (slide: string) => void;
  /** The reader agreed to be known where the comments are. */
  onConsent: () => void;
  onClose: () => void;
}) {
  const { session } = useSlides();
  const { store, refresh, refused, may, own, threads } = comments;
  const online = useOnline();
  const leftUnsaved = useLeftUnsaved(session);
  const searchPeople = useChipSearch(session, true);
  const authorName = useCommentAuthors(session, threads);
  const [filter, setFilter] = useState<CommentFilter>("open");
  /** Someone else may resolve this conversation, and what is being written must not go with it. */
  const [replying, setReplying] = useState<string>();
  const [active, setActive] = useState<string>();
  const [focusRequest, setFocusRequest] = useState<{ url: string }>();
  const [error, setError] = useState<string>();
  const busy = useRef(false);
  const grant = !own && session.mode === "solid" ? session.grantResource : undefined;
  const reason = !store
    ? "You can comment in a moment, once this presentation has saved."
    : !online
      ? "Reconnect to comment on this presentation."
      : may.add === false
        ? "You can read these comments, but not add to them."
        : undefined;
  // Someone else may delete the slide meanwhile, and what is being written must not go with it.
  const last = useRef<Slide>(undefined);
  const about =
    deck.slides.find(({ id }) => id === writing) ??
    (writing && last.current?.id === writing ? last.current : undefined);
  last.current = about;
  const anchor = useMemo<CommentAnchor | undefined>(
    () =>
      about && {
        ...slideAnchor(about),
        exact: `Slide ${about.position + 1}: ${slideAnchor(about).exact}`,
      },
    [about],
  );

  useEffect(() => {
    if (!linked) return;
    const thread = threads.find(({ root }) => commentId(root.url) === linked);
    if (!thread) return;
    onLinked();
    setFilter((now) => (filterThreads([thread], now).length ? now : "all"));
    setActive(thread.root.url);
    setFocusRequest({ url: thread.root.url });
    const target = commentedSlide(deck, thread.root);
    if (target) onSelect(target.id);
  }, [linked, onLinked, threads, deck, onSelect]);

  const search = useCallback<MentionSearch>(
    async (query, signal) => {
      const people = new Map(
        threads
          .flatMap(({ root, replies }) => [root, ...replies])
          .map(({ creator }) => [creator, authorName(creator)]),
      );
      for (const found of await searchPeople(query, signal).catch(() => []))
        if (found.kind === "person") people.set(found.iri, found.label);
      people.delete(session.webId);
      return [...people].map(([webId, displayName]) => ({ webId, displayName }));
    },
    [threads, searchPeople, authorName, session],
  );

  /** `left` is what to say if this fails after the panel has closed. */
  const run = async (
    left: Omit<Unsaved, "app">,
    task: (on: Awaited<NonNullable<typeof store>>) => Promise<unknown>,
  ) => {
    if (!store || busy.current) return false;
    busy.current = true;
    setError(undefined);
    try {
      await task(await store);
      return true;
    } catch (failure) {
      setError(words(failure));
      leftUnsaved({ app: "Slides", ...left });
      return false;
    } finally {
      busy.current = false;
      await refresh();
    }
  };
  const tell = async (comment: DocumentComment) => {
    if (session.mode === "demo") return;
    const warning = await notifyMentioned(session, url, comment);
    if (warning) toast.warning(warning);
  };
  const wrote = (what: string, text: string) => ({ what, detail: `You wrote: ${text}` });
  const select = (comment: DocumentComment) => {
    setActive(comment.url);
    const target = commentedSlide(deck, comment);
    if (target) onSelect(target.id);
  };
  const denied = refused === 401 || refused === 403;

  return (
    <div className="sld-comments">
      <CommentsSidebar
        threads={
          denied
            ? []
            : threads.filter(
                (thread) =>
                  thread.root.url === replying || filterThreads([thread], filter).length > 0,
              )
        }
        onReplying={setReplying}
        authorName={authorName}
        active={active}
        focusRequest={focusRequest}
        composer={denied ? undefined : anchor}
        reason={reason}
        error={
          error ??
          (denied && !grant
            ? "The comments on this presentation aren't shared with you."
            : refused !== undefined && !denied
              ? "Couldn't load comments. Check your connection."
              : undefined)
        }
        webId={session.webId}
        filter={filter}
        setFilter={setFilter}
        select={select}
        close={onClose}
        cancel={() => setWriting(undefined)}
        search={search}
        create={(text, mentions) =>
          run(wrote("comment", text), async (on) => {
            if (!about) throw new Error("That slide has been deleted.");
            await on.start();
            const made = await on.comments.create(
              text,
              session.webId,
              slideAnchor(about),
              undefined,
              mentions,
            );
            setActive(made.url);
            void tell(made);
          })
        }
        actions={{
          owner: own,
          change: may.change !== false,
          reply: (root, text, mentions) =>
            run(wrote("reply", text), async (on) => {
              void tell(await on.comments.reply(root, text, session.webId, undefined, mentions));
            }),
          edit: (comment, text) =>
            run(wrote("edited comment", text), (on) =>
              on.comments.edit(comment, text, session.webId),
            ),
          delete: (comment) =>
            run({ act: "delete", what: "comment" }, (on) =>
              on.comments.delete(comment, session.webId),
            ),
          resolve: (root, resolved) =>
            run({ what: resolved ? "resolved comment" : "reopened comment" }, (on) =>
              on.comments.setResolved(root, resolved, session.webId),
            ),
          copyLink: (root) =>
            void navigator.clipboard.writeText(commentLink(location.href, root.url)).then(
              () => toast.success("Link copied"),
              () =>
                toast.error("Couldn't copy the link. Check that this site may use the clipboard."),
            ),
        }}
        orphan={(comment) => !commentedSlide(deck, comment)}
        orphanNote="The slides these comments were about have been deleted."
      />
      {denied && grant ? (
        <OpenSharedLink
          grant={grant}
          addresses={[commentsFolder(url)]}
          kind="presentation's comments"
          keep={{ session, item: { url, kind: "presentation" } }}
          onGranted={onConsent}
        />
      ) : (
        !about &&
        slide &&
        !denied && (
          <Button
            className="sld-comment-add"
            disabled={!!reason}
            title={reason}
            onClick={() => setWriting(slide.id)}
          >
            Comment on slide {slide.position + 1}
          </Button>
        )
      )}
    </div>
  );
}
