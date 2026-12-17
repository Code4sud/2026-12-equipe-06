import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isLastSlide, nextSlide, startStory, type StoryEnd, type StoryNav } from "../../lib/story";
import { STORY_FINISH, STORY_NEXT, STORY_SKIP, STORY_SLIDES } from "../../lib/storyContent";
import { StorySlide } from "./StorySlides";
import "../../styles/story.css";

/** keeps « Suivant » focused without drawing the keyboard ring on a mouse or touch visit */
function focusNext(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
}

/** how long the slide on screen takes to leave before the next one comes in (matches story.css) */
const LEAVE_MS = 280;

interface StoryPresentationProps {
  /** called once, whatever ends the story; the parent unmounts the component */
  onEnd: (reason: StoryEnd) => void;
}

/**
 * Full-screen story presentation of ClawBot, mounted only while it is shown (a replay mounts it again, from the
 * first slide). Forward only: « Suivant », « Passer la présentation » and the close button; no previous action, and
 * neither a key nor a gesture brings a slide back. Escape closes it at once, like the close button.
 */
export function StoryPresentation({ onEnd }: StoryPresentationProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [nav, setNav] = useState<StoryNav>(() => startStory(STORY_SLIDES.length));
  const [leaving, setLeaving] = useState(false);
  const ended = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const end = useCallback(
    (reason: StoryEnd) => {
      if (ended.current) return;
      ended.current = true;
      window.clearTimeout(timer.current);
      const dialog = dialogRef.current;
      if (dialog?.open) dialog.close();
      onEnd(reason);
    },
    [onEnd],
  );

  // modal from the first frame: the dashboard behind stays mounted and running, but inert
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    focusNext(nextRef.current);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const next = useCallback(() => {
    if (leaving || ended.current) return;
    const following = nextSlide(nav);
    if (!following) {
      end("completed");
      return;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setNav(following);
      return;
    }
    setLeaving(true);
    timer.current = window.setTimeout(() => {
      setNav(following);
      setLeaving(false);
    }, LEAVE_MS);
  }, [end, leaving, nav]);

  const slide = STORY_SLIDES[nav.index];
  const last = isLastSlide(nav);

  return (
    <dialog
      ref={dialogRef}
      className="story"
      data-clawbot-story=""
      aria-labelledby={`story-title-${slide.id}`}
      aria-roledescription="présentation"
      onCancel={(e) => {
        // Escape: closes the whole story at once (never a step back)
        e.preventDefault();
        end("closed");
      }}
      onKeyDown={(e) => {
        // only forward: ArrowRight goes on; ArrowLeft, Backspace or any other key never goes back
        if (e.key === "ArrowRight" && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          next();
        }
      }}
    >
      <div className="story__frame">
        <header className="story__top">
          <ol className="story__progress" aria-label={`Diapositive ${nav.index + 1} sur ${nav.total}`}>
            {STORY_SLIDES.map((s, i) => (
              <li
                key={s.id}
                className={`story__seg ${i < nav.index ? "story__seg--done" : i === nav.index ? "story__seg--on" : ""}`}
                aria-current={i === nav.index ? "step" : undefined}
              >
                <span className="story__segfill" />
              </li>
            ))}
          </ol>
          <button type="button" className="story__close" onClick={() => end("closed")} aria-label="Fermer la présentation" title="Fermer">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className={`story__stage ${leaving ? "story__stage--leaving" : ""}`} aria-live="polite">
          <StorySlide key={slide.id} slide={slide} />
        </div>

        <footer className="story__bottom">
          {!last ? (
            <button type="button" className="story__skip" onClick={() => end("skipped")}>
              {STORY_SKIP}
            </button>
          ) : (
            <span />
          )}
          <span className="story__count" aria-hidden="true">
            {String(nav.index + 1).padStart(2, "0")} / {String(nav.total).padStart(2, "0")}
          </span>
          <button ref={nextRef} type="button" className={`story__next ${last ? "story__next--finish" : ""}`} onClick={next}>
            {last ? STORY_FINISH : STORY_NEXT}
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M3 8h9M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </footer>
      </div>
    </dialog>
  );
}
