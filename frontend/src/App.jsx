import LiveCamera from "./LiveCamera";

export default function App() {
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="/" className="brand"><span className="brand-mark" aria-hidden="true" />AI-Scam</a>
        </div>
      </header>
      <main>
        <LiveCamera />
      </main>
      <footer className="site-footer">
        <div className="site-footer-inner">
          <div>
            <p className="competition-name">Hackathon 2026 · AI Defense &amp; Anti-Scam</p>
            <p>Khoa Công nghệ Thông tin, Trường Đại học Công nghệ Kỹ thuật Thành phố Hồ Chí Minh</p>
          </div>
          <p className="team-credit">Đội thi <strong>Argon.ShipCODE</strong></p>
        </div>
      </footer>
    </>
  );
}
