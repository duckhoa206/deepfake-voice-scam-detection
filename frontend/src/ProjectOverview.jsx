export default function ProjectOverview({ onCameraSelect }) {
  return (
    <>
      <div className="overview-scroll-progress" aria-hidden="true" />
      <section className="overview-hero overview-width" aria-labelledby="overview-title">
        <h1 id="overview-title">
          <span className="overview-headline">Video có thể giả.</span>{" "}
          <em className="overview-emphasis">Hãy xác minh.</em>
        </h1>
        <div className="overview-intro">
          <p>Nếu ai đó dùng gương mặt quen thuộc để nhờ chuyển tiền, hãy gọi lại theo số bạn đã lưu.</p>
          <a className="overview-action" href="#kiem-tra" onClick={onCameraSelect}>
            Mở phần kiểm tra <span aria-hidden="true">↓</span>
          </a>
        </div>
      </section>
      <section className="overview-context" aria-labelledby="context-title">
        <div className="overview-width">
          <h2 id="context-title">Lừa đảo qua mạng đã gây thiệt hại thế nào?</h2>
          <p className="overview-context-description">Video deepfake dùng AI để tạo hoặc chỉnh sửa gương mặt, giọng nói cho giống người thật. Nếu được nhờ chuyển tiền gấp, hãy gác máy và gọi lại theo số bạn đã lưu.</p>
          <div className="overview-columns">
            <article className="overview-figure">
              <h3>
                <span className="overview-figure-prefix">Hơn</span>{" "}
                <strong>6.000</strong>{" "}
                <span className="overview-figure-unit">tỷ đồng</span>
              </h3>
              <p>Thiệt hại ước tính do lừa đảo trực tuyến tại Việt Nam trong 11 tháng đầu năm 2025.</p>
              <a href="https://bocongan.gov.vn/bai-viet/bo-cong-an-tang-cuong-dau-tranh-ngan-chan-voi-toi-pham-lua-dao-tren-khong-gian-mang-1765799429">Bộ Công an, 15/12/2025</a>
            </article>
            <article className="overview-example">
              <h3>Một cuộc họp video giả tại Hồng Kông</h3>
              <p>Tháng 1/2024, kẻ lừa đảo dùng deepfake để mạo danh giám đốc tài chính trong một cuộc họp video ghi sẵn. Người bị lừa đã cho phép chuyển khoản, gây thiệt hại khoảng 200 triệu HKD.</p>
              <a href="https://www.info.gov.hk/gia/general/202406/26/P2024062600192p.htm">Chính quyền Hồng Kông, 26/06/2024</a>
            </article>
          </div>
        </div>
      </section>
      <section className="overview-width overview-guide" aria-labelledby="guide-title">
        <h2 id="guide-title">Ba bước trước khi chuyển tiền</h2>
        <ol role="list">
          <li>
            <span className="overview-step-number" aria-hidden="true">01</span>
            <div className="overview-step-copy"><h3>Tạm dừng</h3><p>Chưa chuyển tiền, kể cả khi người gọi nói việc rất gấp.</p></div>
          </li>
          <li>
            <span className="overview-step-number" aria-hidden="true">02</span>
            <div className="overview-step-copy"><h3>Gọi lại</h3><p>Dùng số điện thoại của người thân mà bạn đã lưu từ trước.</p></div>
          </li>
          <li>
            <span className="overview-step-number" aria-hidden="true">03</span>
            <div className="overview-step-copy"><h3>Hỏi trực tiếp</h3><p>Xác nhận họ có thực sự nhờ bạn chuyển tiền hay không.</p></div>
          </li>
        </ol>
      </section>
    </>
  );
}
