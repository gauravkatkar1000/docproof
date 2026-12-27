import { ImageResponse } from "next/og";

// The preview card LinkedIn, WhatsApp and others show for the link
export const alt = "DocProof: ask your documents, check every answer";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: 80,
          background: "#0d0e10",
          color: "#ececee",
        }}
      >
        <div style={{ fontSize: 40, color: "#2dd4bf" }}>DocProof</div>
        <div style={{ fontSize: 76, marginTop: 24, lineHeight: 1.15 }}>Ask your documents. Check every answer.</div>
        <div style={{ fontSize: 34, marginTop: 32, color: "#9b9ca4" }}>
          Answers only from the files, with sources. Says so when the answer isn&apos;t there.
        </div>
      </div>
    ),
    size,
  );
}
