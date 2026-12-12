import { useRef } from "react";
import { gsap } from "gsap";
import { useGSAP } from "@gsap/react";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(useGSAP, ScrollTrigger);

export default function HowItWorks({ header }) {
  const anchor = useRef(null);
  const stage = useRef(null);
  const section = useRef(null);
  const steps = useRef(null);
  useGSAP(() => {
    const media = gsap.matchMedia(anchor.current);
    media.add("(prefers-reduced-motion: no-preference)", (_, contextSafe) => {
      const anchorElement = anchor.current;
      const stageElement = stage.current;
      const root = document.documentElement;
      const topOffset = () => parseFloat(getComputedStyle(root).scrollPaddingTop);
      let animation;
      let pinned;

      const updateLayout = contextSafe(() => {
        const remainingHeight = window.innerHeight - topOffset() - section.current.offsetHeight;
        const canPin = remainingHeight >= 0;
        const centerOffset = Math.max(0, Math.floor(remainingHeight / 2));
        anchorElement.style.scrollMarginTop = centerOffset + "px";
        if (pinned === canPin) {
          animation?.scrollTrigger.refresh();
          return;
        }

        animation?.revert();
        pinned = canPin;
        stageElement.toggleAttribute("data-pinned", pinned);
        animation = gsap.from(steps.current.querySelector(".how-progress"), {
          scaleY: 0,
          ease: "none",
          scrollTrigger: {
            trigger: pinned ? anchor.current : steps.current,
            start: pinned
              ? () => `top ${topOffset() + parseFloat(anchorElement.style.scrollMarginTop)}px`
              : () => `center ${(window.innerHeight + topOffset()) / 2}px`,
            end: () => `+=${Math.round(steps.current.offsetHeight * 4 / 3)}`,
            pin: pinned ? stageElement : false,
            scrub: true,
          },
        });
      });

      updateLayout();
      const observer = new ResizeObserver(updateLayout);
      observer.observe(anchor.current.previousElementSibling);
      observer.observe(section.current);
      observer.observe(header.current);
      window.addEventListener("resize", updateLayout);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", updateLayout);
        anchorElement.style.removeProperty("scroll-margin-top");
        stageElement.removeAttribute("data-pinned");
      };
    });
    return () => media.revert();
  }, { scope: anchor });

  return (
    <section ref={anchor} id="cach-hoat-dong" aria-labelledby="how-title" tabIndex={-1}>
      <div ref={stage} className="how-stage">
        <div ref={section} className="how-it-works">
          <h2 id="how-title">Hướng dẫn</h2>
          <div className="how-steps" ref={steps}>
            <span className="how-progress" aria-hidden="true" />
            <ol>
              <li><h3>Chọn nguồn</h3><p>Bật camera hoặc mic trong cuộc gọi. Nếu đã có ảnh, video hay đoạn ghi âm, hãy chọn tệp cần kiểm tra.</p></li>
              <li><h3>Kiểm tra</h3><p>Theo dõi trạng thái xử lý. Nếu hình ảnh hoặc âm thanh chưa đủ rõ, hãy thử lại với nguồn rõ hơn.</p></li>
              <li><h3>Đọc kết quả</h3><p>Mức nghi vấn giúp bạn quyết định khi nào cần xác minh thêm. Nếu có yêu cầu chuyển tiền, hãy gọi lại theo số đã lưu.</p></li>
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
