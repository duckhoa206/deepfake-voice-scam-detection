import { useEffect, useState } from "react";
import MeetDashboard from "./MeetDashboard";
import LiveCamera from "./LiveCamera";
import RibbonBackground from "./RibbonBackground";
import UploadAnalysis from "./UploadAnalysis";

export default function App() {
  const [mode, setMode] = useState("live");
  const [manage, setManage] = useState(() => location.hash === "#quan-ly");
  useEffect(() => {
    const update = () => setManage(location.hash === "#quan-ly");
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  function openMode(next) {
    if (manage) location.hash = "";
    setMode(next);
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="/" className="brand"><span className="brand-mark" aria-hidden="true" />AI-Scam</a>
          <nav className="tool-nav" aria-label="Chế độ kiểm tra">
            <button type="button" aria-pressed={!manage && mode === "live"} onClick={() => openMode("live")}>Trực tiếp</button>
            <button type="button" aria-pressed={!manage && mode === "file"} onClick={() => openMode("file")}>Tải tệp</button>
            <button type="button" aria-pressed={manage} onClick={() => { location.hash = "quan-ly"; }}>Quản lý Meet</button>
          </nav>
        </div>
      </header>
      <main>
        <RibbonBackground />
        {manage ? <MeetDashboard /> : mode === "live" ? <LiveCamera /> : <UploadAnalysis />}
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
