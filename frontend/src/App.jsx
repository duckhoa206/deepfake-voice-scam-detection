import { useLayoutEffect, useRef, useState } from "react";
import LiveCamera from "./LiveCamera";
import ProjectOverview from "./ProjectOverview";
import HowItWorks from "./HowItWorks";
import UploadAnalysis from "./UploadAnalysis";
import callGuardLogo from "./callguard.svg";

const sections = [
  ["tong-quan", "Tổng quan"],
  ["cach-hoat-dong", "Hướng dẫn"],
  ["kiem-tra", "Trực tiếp"],
  ["tai-tep", "Tải tệp"],
];

export default function App() {
  const header = useRef(null);
  const navigation = useRef(null);
  const liveLink = useRef(null);
  const main = useRef(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [current, setCurrent] = useState("tong-quan");
  const [uploadOnly, setUploadOnly] = useState(() => location.hash === "#tai-tep");

  useLayoutEffect(() => {
    const root = document.documentElement;
    const targets = sections.map(([id]) => document.getElementById(id));
    let frame = 0;
    let restoreFrame = 0;

    function syncSection() {
      frame = 0;
      if (location.hash === "#tai-tep") {
        setCurrent("tai-tep");
        return;
      }
      const boundary = Number.parseFloat(getComputedStyle(root).scrollPaddingTop) + 16;
      const lastVisible = targets.findLastIndex(target => {
        const margin = parseFloat(getComputedStyle(target).scrollMarginTop);
        return target.getBoundingClientRect().top <= boundary + margin;
      });
      const atBottom = window.scrollY > 0 && window.scrollY + window.innerHeight >= root.scrollHeight - 2;
      const uploadVisible = targets.at(-1).getBoundingClientRect().top <= (boundary + window.innerHeight) / 2;
      setCurrent(sections[atBottom || uploadVisible ? sections.length - 1 : Math.max(0, lastVisible)][0]);
    }

    function queueSync() {
      if (!frame) frame = requestAnimationFrame(syncSection);
    }

    function measure() {
      root.style.setProperty("--navigation-height", navigation.current.offsetHeight + 1 + "px");
      root.style.setProperty("--header-height", header.current.offsetHeight + "px");
      queueSync();
    }

    function resolveHash(initial = false) {
      if (location.hash === "#quan-ly") {
        history.replaceState(history.state, "", location.pathname + location.search + "#kiem-tra");
        document.getElementById("kiem-tra").scrollIntoView({ behavior: "instant" });
      } else if (initial) {
        targets.find(target => "#" + target.id === location.hash)?.scrollIntoView({ behavior: "instant" });
      }
      queueSync();
    }

    const observer = new ResizeObserver(measure);
    observer.observe(header.current);
    observer.observe(main.current);
    window.addEventListener("scroll", queueSync, { passive: true });
    function onHashChange(event) {
      cancelAnimationFrame(restoreFrame);
      setUploadOnly(location.hash === "#tai-tep");
      if (new URL(event.oldURL).hash === "#tai-tep" && location.hash !== "#tai-tep") {
        // Let the restored sections measure their scroll offsets before jumping.
        restoreFrame = requestAnimationFrame(() => {
          restoreFrame = requestAnimationFrame(() => resolveHash(true));
        });
      } else {
        resolveHash();
      }
    }
    window.addEventListener("hashchange", onHashChange);
    measure();
    resolveHash(true);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(restoreFrame);
      window.removeEventListener("scroll", queueSync);
      window.removeEventListener("hashchange", onHashChange);
      root.style.removeProperty("--header-height");
      root.style.removeProperty("--navigation-height");
    };
  }, []);

  return (
    <>
      <header className="topbar" ref={header}>
        <div className="topbar-inner" ref={navigation}>
          <a href="#tong-quan" className="brand">
            <img className="brand-mark" src={callGuardLogo} width="36" height="36" alt="" />
            CallGuard
          </a>
          <nav className="tool-nav" aria-label="Các phần của CallGuard">
            {sections.map(([id, label]) => (
              <a key={id} href={"#" + id} ref={id === "kiem-tra" ? liveLink : undefined}
                aria-current={current === id ? "location" : undefined}>{label}</a>
            ))}
          </nav>
        </div>
        <div ref={setStatusTarget} className="header-session-slot" />
      </header>
      <main ref={main} data-upload-only={uploadOnly || undefined}>
        <ProjectOverview />
        <HowItWorks header={header} />
        <LiveCamera statusTarget={statusTarget} navigation={navigation} liveLink={liveLink} />
        <UploadAnalysis standalone={uploadOnly} />
      </main>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <p className="competition-name">Hackathon 2026 | AI Defense &amp; Anti-Scam</p>
          <p className="team-credit"><strong>Argon.ShipCODE</strong></p>
          <p className="site-footer-school">Khoa Công nghệ Thông tin, Trường Đại học Công nghệ Kỹ thuật Thành phố Hồ Chí Minh</p>
        </div>
      </footer>
    </>
  );
}
