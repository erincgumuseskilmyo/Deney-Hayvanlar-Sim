/**
 * YEREL ETİK KURUL (HADYEK) ÜYELERİ
 *
 * Kitap: HADYEK en az 5, en fazla 21 üyeden oluşur ve ayda en az bir kez
 * toplanır (Bölüm 2). Üyelerin adları, meslekleri ve replikleri kurgusaldır
 * (oyun tasarımı kararı). 3B modeller Blender'da üretilmiştir:
 * tools/etik_kurul_modelleri.py → public/models/ethics_member_<id>.glb
 */
export const BOARD_MEMBERS = [
  {
    id: 'chair_vet', name: 'Prof. Dr. Selim Aksoy', role: 'Kurul Başkanı · Veteriner Hekim',
    color: '#2f7f7a',
    open: 'Toplantıyı açıyorum. Gündemdeki başvuruları sırayla görüşelim.',
    back: 'Eksikler doğru tespit edildi. Başvuruyu geri gönderiyoruz.',
    ok: 'Form eksiksiz. Onaylıyoruz.',
    miss: 'Bu kararı tutanağa şerh düşerek yazıyorum.'
  },
  {
    id: 'scientist', name: 'Doç. Dr. Elif Karaman', role: 'Bilim İnsanı',
    color: '#7fae8a',
    open: 'Yöntem bölümlerine özellikle dikkat edelim.',
    back: 'İyi yakaladınız; bu haliyle yöntem kabul edilemezdi.',
    ok: 'Yöntem açısından itirazım yok.',
    miss: 'Bence formda gözden kaçan bir nokta vardı.'
  },
  {
    id: 'statistician', name: 'Dr. Kerem Yıldız', role: 'İstatistikçi',
    color: '#d8a441',
    open: 'Hayvan sayılarının grup sayısıyla tutarlı olup olmadığına bakacağım.',
    back: 'Doğru, bu form bu haliyle geçemezdi.',
    ok: 'Sayılar tutarlı.',
    miss: 'Hesaplar tutmuyordu; tekrar kontrol etmeliyiz.'
  },
  {
    id: 'civil', name: 'Ayşe Demirtaş', role: 'Kurum Dışı Sivil Üye',
    color: '#c46a4a',
    open: 'Hayvanların barındırma koşulları benim için önemli.',
    back: 'Hayvanlar adına doğru bir karar.',
    ok: 'Refah açısından içim rahat.',
    miss: 'Hayvan refahı konusunda endişelerim var.'
  },
  {
    id: 'lawyer', name: 'Av. Murat Ergin', role: 'Hukukçu Üye',
    color: '#2f3b52',
    open: 'Formun yönetmelikteki zorunlu alanlarını ben kontrol edeceğim.',
    back: 'Yerinde karar; eksik form onaylanamaz.',
    ok: 'Mevzuata uygun.',
    miss: 'Zorunlu bir alan eksik geçti.'
  }
];
