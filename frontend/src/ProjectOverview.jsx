import { useRef } from "react";
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import incomingSmall from "./assets/incoming-640.webp";
import incomingLarge from "./assets/incoming-1200.webp";
import videoSmall from "./assets/video-640.webp";
import videoLarge from "./assets/video-1200.webp";
import viewfinder from "./assets/callguard-viewfinder.svg";
import "./overview.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

export default function ProjectOverview() {
  const overview = useRef(null);

  useGSAP(() => {
    const section = overview.current;
    const media = gsap.matchMedia(section);
    media.add({
      desktop: "(min-width: 46rem) and (min-height: 32rem)",
      motion: "(prefers-reduced-motion: no-preference)",
    }, ({ conditions }) => {
      if (!conditions.motion) return;
      const hero = section.querySelector(".overview-hero");
      const copy = section.querySelector(".overview-copy");
      const scene = section.querySelector(".call-scene");
      function measureHero() {
        if (conditions.desktop) {
          hero.style.setProperty("--hero-content-height", Math.max(copy.offsetHeight, scene.offsetHeight) + "px");
          hero.setAttribute("data-measured", "");
        }
      }
      measureHero();
      const corners = Array.from(scene.querySelectorAll(".scene-corner"));
      const inset = "inset(32% 23% 33% 27%)";
      const timeline = gsap.timeline({
        defaults: { ease: "none" },
        scrollTrigger: {
          trigger: conditions.desktop ? section : scene,
          start: conditions.desktop ? () => "top " + parseFloat(getComputedStyle(hero).top) + "px" : "clamp(top 68%)",
          end: conditions.desktop ? () => "+=" + (section.offsetHeight - hero.offsetHeight) : "center 32%",
          invalidateOnRefresh: true,
          scrub: 0.35,
        },
      });
      timeline.fromTo(corners, {
        x: 0, y: 0,
        xPercent: index => [31, -31, -31, 31][index],
        yPercent: index => [24, 24, -24, -24][index],
      }, { xPercent: 0, yPercent: 0, duration: 0.56, ease: "power2.inOut" }, 0)
        .to(".scene-corner i", { scale: 0.64, duration: 0.56, ease: "power2.inOut" }, 0)
        .to(".scene-intro", { opacity: 0, duration: 0.5, ease: "power2.inOut" }, 0.03)
        .addLabel("phone", 0.69)
        .to(".incoming-photo", { scale: 1.32, duration: 0.64, ease: "power2.inOut" }, "phone")
        .to(corners, {
          xPercent: index => [24, -20, -20, 24][index],
          yPercent: index => [29, 29, -30, -30][index],
          duration: 0.64, ease: "power2.inOut",
        }, "phone")
        .fromTo(".video-photo", { clipPath: inset, opacity: 0 },
          { opacity: 1, duration: 0.27, ease: "power2.inOut" }, "phone+=0.37")
        .to(".video-photo", { clipPath: "inset(0%)", duration: 0.54, ease: "power2.inOut" }, "phone+=0.64")
        .to(corners, { xPercent: 0, yPercent: 0, duration: 0.54, ease: "power2.inOut" }, "phone+=0.64");
      const observer = new ResizeObserver(() => {
        measureHero();
        timeline.scrollTrigger.refresh();
      });
      observer.observe(copy);
      observer.observe(scene);
      return () => {
        observer.disconnect();
        hero.removeAttribute("data-measured");
        hero.style.removeProperty("--hero-content-height");
      };
    });
    return () => media.revert();
  }, { scope: overview });

  return (
    <section ref={overview} id="tong-quan" className="overview" tabIndex={-1} aria-labelledby="overview-title">
      <div className="overview-hero">
        <div className="overview-copy">
          <h1 id="overview-title" className="overview-title">Nhận diện dấu hiệu giả&nbsp;mạo trong cuộc gọi</h1>
          <p>Kiểm tra giọng nói và hình ảnh khi đang gọi, hoặc chọn một tệp để xem mức nghi vấn.</p>
          <div className="overview-actions">
            <a className="overview-primary" href="#kiem-tra">Kiểm tra trực tiếp <span aria-hidden="true">↓</span></a>
            <a className="overview-secondary" href="#tai-tep">Chọn tệp</a>
          </div>
        </div>
        <div className="call-scene" role="img" aria-label="Biểu tượng CallGuard và hình minh họa cuộc gọi">
          <img className="incoming-photo" src={incomingLarge} srcSet={`${incomingSmall} 640w, ${incomingLarge} 1200w`}
            sizes="(max-width: 46rem) 92vw, 48vw" alt="" fetchPriority="high" />
          <img className="video-photo" src={videoLarge} srcSet={`${videoSmall} 640w, ${videoLarge} 1200w`}
            sizes="(max-width: 46rem) 92vw, 48vw" alt="" />
          <div className="scene-intro">
            <img src={viewfinder} width="192" height="192" alt="" />
          </div>
          <div className="scene-frame" aria-hidden="true">
            <span className="scene-corner"><i /></span>
            <span className="scene-corner"><i /></span>
            <span className="scene-corner"><i /></span>
            <span className="scene-corner"><i /></span>
          </div>
        </div>
      </div>
    </section>
  );
}
