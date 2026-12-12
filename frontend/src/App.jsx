import { useEffect, useState } from "react";
import LiveCamera from "./LiveCamera";
import RibbonBackground from "./RibbonBackground";
import UploadAnalysis from "./UploadAnalysis";

export default function App() {
  const [mode, setMode] = useState("live");
  useEffect(() => {
    function redirectMeet() {
      if (location.hash !== "#quan-ly") return;
      history.replaceState(history.state, "", location.pathname + location.search);
      setMode("live");
    }
    redirectMeet();
    window.addEventListener("hashchange", redirectMeet);
    return () => window.removeEventListener("hashchange", redirectMeet);
  }, []);

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="/" className="brand"><span className="brand-mark" aria-hidden="true" />AI-Scam</a>
          <nav className="tool-nav" aria-label="Chế độ kiểm tra">
            <button type="button" aria-pressed={mode === "live"} onClick={() => setMode("live")}>Trực tiếp</button>
            <button type="button" aria-pressed={mode === "file"} onClick={() => setMode("file")}>Tải tệp</button>
          </nav>
        </div>
      </header>
      <main>
        <RibbonBackground />
        {mode === "live" ? <LiveCamera /> : <UploadAnalysis />}
      </main>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <p className="competition-name">Hackathon 2026 | AI Defense &amp; Anti-Scam</p>
          <p className="team-credit">Đội thi <strong>Argon.ShipCODE</strong></p>
          <p className="site-footer-school">Khoa Công nghệ Thông tin, Trường Đại học Công nghệ Kỹ thuật Thành phố Hồ Chí Minh</p>
        </div>
      </footer>
    </>
  );
}
