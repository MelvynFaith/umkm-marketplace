import { useEffect, useState } from 'react';

type Category = 'ALL' | 'FOOD' | 'CLOTHING';
const slides: { category: Category; eyebrow: string; title: string; text: string; action: string; image: string; srcSet?: string; alt: string; caption: string }[] = [
  { category: 'ALL', eyebrow: 'DARI PELAKU USAHA LOKAL', title: 'Produk lokal, pilihan sehari-hari.', text: 'Kenali karya dan temukan produk dari pelaku UMKM Indonesia.', action: 'Jelajahi katalog', image: '/hero/hero-1.webp', alt: 'Ilustrasi kerajinan lokal dan perlengkapan sehari-hari', caption: 'Ragam karya, satu tempat.' },
  { category: 'FOOD', eyebrow: 'MAKANAN', title: 'Teman santai, cita rasa lokal.', text: 'Jelajahi pilihan makanan. Periksa harga, stok, dan tanggal kedaluwarsa sebelum memilih.', action: 'Lihat makanan', image: '/products/kopi-rumpun-arabika-960.webp', srcSet: '/products/kopi-rumpun-arabika-480.webp 480w, /products/kopi-rumpun-arabika-960.webp 960w', alt: 'Mockup merek fiktif Kopi Rumpun Arabika', caption: 'Temukan pilihan dari usaha lokal.' },
  { category: 'CLOTHING', eyebrow: 'PAKAIAN UMKM', title: 'Gaya sehari-hari, karya usaha lokal.', text: 'Temukan pilihan pakaian dan lihat ukuran yang tersedia langsung di katalog.', action: 'Lihat pakaian', image: '/products/kaos-laras-katun-960.webp', srcSet: '/products/kaos-laras-katun-480.webp 480w, /products/kaos-laras-katun-960.webp 960w', alt: 'Mockup merek fiktif kaos Laras Sandang', caption: 'Kenali produk sebelum memilih.' },
];

export function HeroCarousel({ selectCategory }: { selectCategory: (category: Category) => void }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => { document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    if (!playing || focused || hidden) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % slides.length), 5000);
    return () => window.clearInterval(timer);
  }, [playing, focused, hidden, index]);
  return <section className="hero-carousel" aria-label="Banner pilihan UMKM" aria-roledescription="carousel"
    onPointerDown={() => setFocused(false)}
    onFocusCapture={e => setFocused((e.target as HTMLElement).matches(':focus-visible'))} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
    <button className="hero-play" type="button" onClick={() => setPlaying(value => !value)}>{playing ? 'Jeda banner' : 'Putar otomatis'}</button>
    <div className="hero-window">
      <div className="hero-track" style={{ transform: `translateX(-${index * 100}%)` }} aria-live={playing ? 'off' : 'polite'}>
        {slides.map((slide, position) => <article key={slide.category} className={`hero hero-slide hero-slide-${slide.category.toLowerCase()}`}
          role="group" aria-roledescription="slide" aria-label={`${position + 1} dari ${slides.length}`} aria-hidden={position !== index} inert={position !== index}>
          <div className="hero-copy">
            <span className="eyebrow">{slide.eyebrow}</span>
            <h1>{slide.title}</h1><p>{slide.text}</p>
            <a href="#produk" className="text-link" onClick={e => {
              e.preventDefault(); selectCategory(slide.category);
              document.getElementById('produk')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
            }}>{slide.action}<span aria-hidden="true">&#8594;</span></a>
          </div>
          <div className="hero-photo"><img src={slide.image} srcSet={slide.srcSet} sizes={slide.srcSet ? '(max-width: 640px) 100vw, 585px' : undefined} alt={slide.alt} {...(position === 0 ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })} decoding="async" onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = '/product-placeholder.svg'; }} /><span>{slide.caption}</span></div>
        </article>)}
      </div>
    </div>
    <div className="hero-controls">
      <div className="hero-dots" aria-label="Pilih banner">{slides.map((slide, position) => <button key={slide.category} type="button" aria-label={`Tampilkan banner ${position + 1}: ${slide.eyebrow}`} aria-pressed={index === position} onClick={() => setIndex(position)}><span /></button>)}</div>
    </div>
  </section>;
}
