export class AssetManager{

    constructor(){
        this.images = new Map();
        this.fonts = new Map();
    }

    loadImage(key, url){
        return new Promise((resolve) => {
            const img = new Image();
            img.src = url;
            img.onload = () => { this.images.set(key, img); resolve(img); };
            img.onerror = (err) => { console.error(`[AssetManager] Gagal load gambar: ${key}`, err); resolve(null); };
        });
    }

    loadFont(name, url){
        return new Promise((resolve) => {
            const font = new FontFace(name, `url(${url})`);
            font.load().then((loadedFont) => { document.fonts.add(loadedFont); this.fonts.set(name, loadedFont); resolve(loadedFont); }).catch((err) => { console.error(`[AssetManager] Gagal load font: ${name}`, err); resolve(null); });
        });
    }

    get(key){
        return this.images.get(key);
    }
}
