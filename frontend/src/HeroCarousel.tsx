import { useEffect, useState } from 'react';
import images from './reference-images.json';

type Category = 'ALL' | 'FOOD' | 'CLOTHING';
const slides: { category: Category; eyebrow: string; title: string; text: string; action: string; image: string; alt: string; caption: string }[] = [
  { category: 'ALL', eyebrow: 'DARI PELAKU USAHA LOKAL', title: 'Produk lokal, pilihan sehari-hari.', text: 'Kenali karya dan temukan produk dari pelaku UMKM Indonesia.', action: 'Jelajahi katalog', image: images.hero, alt: 'Ilustrasi kerajinan lokal dan perlengkapan sehari-hari', caption: 'Ragam karya, satu tempat.' },
  { category: 'FOOD', eyebrow: 'MAKANAN & MINUMAN', title: 'Teman santai, cita rasa lokal.', text: 'Jelajahi pilihan makanan dan minuman. Periksa harga, stok, dan tanggal kedaluwarsa sebelum memilih.', action: 'Lihat makanan & minuman', image: images.coffee, alt: 'Ilustrasi kemasan kopi lokal', caption: 'Temukan pilihan dari usaha lokal.' },
  { category: 'CLOTHING', eyebrow: 'FASHION UMKM', title: 'Gaya sehari-hari, karya usaha lokal.', text: 'Temukan pilihan pakaian dan lihat ukuran yang tersedia langsung di katalog.', action: 'Lihat fashion', image: '/clothing.svg', alt: 'Ilustrasi kaos biru', caption: 'Kenali produk sebelum memilih.' },
];

export function HeroCarousel({ selectCategory }: { selectCategory: (category: Category) => void }) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => { if (preference.matches) setPlaying(false); };
    document.addEventListener('visibilitychange', visibility);
    preference.addEventListener('change', motion);
    return () => { document.removeEventListener('visibilitychange', visibility); preference.removeEventListener('change', motion); };
  }, []);
  useEffect(() => {
    if (!playing || hovered || focused || hidden) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % slides.length), 5000);
    return () => window.clearInterval(timer);
  }, [playing, hovered, focused, hidden, index]);
  return <section className="hero-carousel" aria-label="Banner pilihan UMKM" aria-roledescription="carousel"
    onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true); }}
    onPointerLeave={() => setHovered(false)} onPointerDown={e => { if (e.pointerType === 'touch') setPlaying(false); }}
    onFocusCapture={() => setFocused(true)} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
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
          <div className="hero-photo"><img src={slide.image} alt={slide.alt} onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = '/product-placeholder.svg'; }} /><span>{slide.caption}</span></div>
        </article>)}
      </div>
    </div>
    <div className="hero-controls">
      <div className="hero-dots" aria-label="Pilih banner">{slides.map((slide, position) => <button key={slide.category} type="button" aria-label={`Tampilkan banner ${position + 1}: ${slide.eyebrow}`} aria-pressed={index === position} onClick={() => setIndex(position)}><span /></button>)}</div>
      <span className="hero-count">{index + 1} / {slides.length}</span>
      <button className="hero-play" type="button" onClick={() => setPlaying(value => !value)}>{playing ? 'Jeda banner' : 'Putar otomatis'}</button>
      <button type="button" aria-label="Banner sebelumnya" onClick={() => setIndex(value => (value + slides.length - 1) % slides.length)}>&#8592;</button>
      <button type="button" aria-label="Banner berikutnya" onClick={() => setIndex(value => (value + 1) % slides.length)}>&#8594;</button>
    </div>
  </section>;
}
