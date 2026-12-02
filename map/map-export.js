(function () {
  "use strict";

  const grid = document.querySelector("#tileGrid");
  const button = document.querySelector("#exportMapButton");
  const status = document.querySelector("#mapExportStatus");
  const artwork = ".tile-image img, .tile-c5-heading image";
  const markers = ".map-token, .map-edge-token";
  const labels = ".tile-back-fallback, .tile-unexplored-marker, .tile-note-marker, .adjacency-badge";

  function loadImage(source) {
    const image = new Image();
    const url = new URL(source, document.baseURI);
    image.src = window.ATOAndroid && url.protocol === "file:"
      ? window.ATOAndroid.readExportImageData(decodeURIComponent(url.pathname.replace(/^\/android_asset\/web\//, "")))
      : url.href;
    return image.decode().then(() => image);
  }

  function paintLabel(ctx, text, position, style) {
    const [x, y, width, height] = position;
    ctx.fillStyle = style.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, Math.min(height / 2, parseFloat(style.borderRadius) || 0));
    ctx.fill();
    if (text) {
      ctx.fillStyle = style.color;
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x + width / 2, y + height / 2, width);
    }
  }

  async function exportMap() {
    button.disabled = true;
    status.hidden = false;
    status.textContent = "正在生成地图…";
    try {
      // The map's artwork handler can replace a missing optional layer with
      // a legacy image and then a labeled card back.
      for (let attempt = 0; attempt < 4; attempt++) {
        const pending = [...grid.querySelectorAll(".tile-image img")].filter(image => !image.complete);
        if (!pending.length) break;
        await Promise.allSettled(pending.map(image => image.decode()));
      }
      const tiles = [...grid.querySelectorAll(".tile-card")];
      if (!tiles.length) {
        status.textContent = "当前没有可导出的地图板块。";
        return;
      }
      const bounds = grid.getBoundingClientRect();
      const tileWidth = tiles[0].getBoundingClientRect().width;
      const scale = Math.min(220 / tileWidth, 3600 / Math.max(bounds.width, bounds.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(bounds.width * scale);
      canvas.height = Math.ceil(bounds.height * scale);
      const ctx = canvas.getContext("2d");
      const cycle = grid.className.match(/\bcycle-(c[1-5])\b/)?.[1] || "map";
      const relative = (element) => {
        const rect = element.getBoundingClientRect();
        return [rect.left - bounds.left, rect.top - bounds.top, rect.width, rect.height];
      };
      const images = new Map();
      const pendingImages = [];
      const snapshotImage = (element) => {
        const source = element.currentSrc || element.getAttribute("src") || element.getAttribute("href");
        if (!images.has(source)) {
          images.set(source, null);
          pendingImages.push(loadImage(source).then(image => images.set(source, image), () => {}));
        }
        const style = getComputedStyle(element);
        return { source, position: relative(element), fit: style.objectFit, filter: style.filter };
      };
      const cards = tiles.map((tile) => ({
        id: tile.dataset.id,
        position: relative(tile),
        artwork: [...tile.querySelectorAll(artwork)].map(snapshotImage),
        markers: [...tile.querySelectorAll(markers)].map(snapshotImage),
        labels: [...tile.querySelectorAll(labels)].map(label => {
          const { backgroundColor, borderRadius, color, fontWeight, fontSize, fontFamily } = getComputedStyle(label);
          return {
            text: label.textContent.trim(), position: relative(label),
            style: { backgroundColor, borderRadius, color, fontWeight, fontSize, fontFamily },
          };
        }),
      }));
      const gridStyle = getComputedStyle(grid);
      const showGrid = Boolean(grid.querySelector(".map-grid-overlay"));
      const columns = Number(gridStyle.getPropertyValue("--map-cols"));
      const rows = Number(gridStyle.getPropertyValue("--map-rows"));
      ctx.scale(scale, scale);
      ctx.fillStyle = gridStyle.backgroundColor;
      ctx.fillRect(0, 0, bounds.width, bounds.height);
      await Promise.all(pendingImages);

      function paintImage(layer) {
        const image = images.get(layer.source);
        if (!image) return;
        let [x, y, width, height] = layer.position;
        if (layer.fit === "contain" || layer.fit === "cover") {
          const ratio = Math[layer.fit === "contain" ? "min" : "max"](
            width / image.naturalWidth, height / image.naturalHeight,
          );
          x += (width - image.naturalWidth * ratio) / 2;
          y += (height - image.naturalHeight * ratio) / 2;
          width = image.naturalWidth * ratio;
          height = image.naturalHeight * ratio;
        }
        ctx.filter = layer.filter;
        ctx.drawImage(image, x, y, width, height);
        ctx.filter = "none";
      }

      for (const card of cards) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(...card.position);
        ctx.clip();
        const base = card.artwork[0];
        if (base && !images.get(base.source)) {
          paintLabel(ctx, card.id, card.position, {
            backgroundColor: "#4b493e", color: "#fff", fontWeight: "800",
            fontSize: `${tileWidth / 5}px`, fontFamily: "system-ui",
          });
        } else {
          card.artwork.forEach(paintImage);
        }
        card.markers.forEach(paintImage);
        for (const { text, position, style } of card.labels) paintLabel(ctx, text, position, style);
        ctx.restore();
      }
      if (showGrid && columns > 0 && rows > 0) {
        ctx.beginPath();
        for (let column = 0; column <= columns; column++) {
          const x = column * bounds.width / columns;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, bounds.height);
        }
        for (let row = 0; row <= rows; row++) {
          const y = row * bounds.height / rows;
          ctx.moveTo(0, y);
          ctx.lineTo(bounds.width, y);
        }
        ctx.lineWidth = 1 / scale;
        ctx.strokeStyle = "rgba(240, 184, 50, 0.38)";
        ctx.stroke();
      }
      const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("Canvas encoding failed");
      const url = URL.createObjectURL(png);
      const link = document.createElement("a");
      link.href = url;
      link.download = `ato-${cycle}-map.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = [...images.values()].includes(null)
        ? "已生成地图 PNG，部分素材未能载入。"
        : "已生成地图 PNG。";
    } catch (error) {
      console.error(error);
      status.textContent = "地图导出失败，请重试。";
    } finally {
      button.disabled = false;
    }
  }

  button.addEventListener("click", exportMap);
})();
