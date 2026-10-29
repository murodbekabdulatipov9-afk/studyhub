package Store;
# ==========================================================================
# StudyHub — MATERIALLAR OMBORI VA PDF FAYLLAR
# --------------------------------------------------------------------------
# Saqlash joylari (ikkalasi ham .gitignore da, ya'ni GitHub'ga tushmaydi):
#   private/materials.json  -> materiallar ro'yxati (kichik "baza")
#   private/uploads/        -> yuklangan PDF fayllar
#
# Bu fayllar OMMaviy papkada EMAS: brauzer ularga to'g'ridan-to'g'ri
# kira olmaydi. PDF faqat /files/<tasodifiy-nom>.pdf orqali, server
# ruxsat berib, ochiladi.
#
# Kelajikda: JSON o'rniga Supabase (Postgres) + Storage qo'llanadi.
# ==========================================================================

use strict;
use warnings;
use JSON::PP;
use File::Path qw(make_path);
use Digest::SHA qw(sha256_hex);
use MIME::Base64 qw(decode_base64);

our $STORE_FILE   = 'private/materials.json';
our $UPLOADS_DIR  = 'private/uploads';
our $MAX_PDF_SIZE = 10 * 1024 * 1024;    # 10 MB

sub _now { my @t = localtime(); sprintf '%04d-%02d-%02dT%02d:%02d:%02d',
  $t[5] + 1900, $t[4] + 1, @t[3, 2, 1, 0]; }

sub _init_dirs {
  return if -d $UPLOADS_DIR;
  make_path($UPLOADS_DIR);
  eval { chmod 0700, $UPLOADS_DIR };    # Windows'da e'tiborsiz qolishi mumkin
}

# --------------------------- data.js dan boshlang'ich ---------------------
# data.js — namuna ma'lumotlar. Server uni birinchi marta o'qib,
# private/materials.json ichiga "boshlang'ich baza" sifatida ko'chiradi.
# Shu tariqa ma'lumot nusxasi ikki joyda turmaydi.
#
# ESLATMA: data.js — JavaScript, u JSON EMAS: kalitlar larsonsiz yozilgan
# (id: "tibbiyot"). Shuning uchun avval JS massivini JSON ko'rinishiga
# keltiramiz: yangi qatordagi larsonsiz kalitni tirnoqqa olamiz va
# oxirgi vergullarni olib tashlaymiz. Faqat shu ikkita xavfsiz kengaytirma
# qo'llanadi — data.js fayli o'zgartirilmaydi.

sub _js_to_json {
  my ($js) = @_;
  $js =~ s/(\n[ \t]*)([A-Za-z_][A-Za-z0-9_]*)\s*:/$1"$2":/g;
  $js =~ s/,\s*([}\]])/$1/g;
  return $js;
}

sub _datajs_array {
  my ($name) = @_;
  open my $fh, '<:encoding(UTF-8)', 'data.js' or return undef;
  local $/;
  my $src = <$fh>;
  close $fh;
  return undef unless defined $src;
  return undef unless $src =~ /const\s+$name\s*=\s*(\[.*?\])\s*;/s;
  my $json = _js_to_json($1);
  my $arr  = eval { JSON::PP->new->utf8(0)->decode($json) };
  return undef if $@ || ref($arr) ne 'ARRAY';
  return $arr;
}

sub _seed_from_datajs {
  my $arr = _datajs_array('STUDYHUB_MATERIALS');
  return undef unless $arr;
  for my $m (@$arr) { $m->{sample} = JSON::PP::true; }   # namuna deb belgilaymiz
  return $arr;
}

# Kategoriyalar ro'yxati ham data.js dan olinadi (id lari tekshirish uchun)
sub category_ids {
  my $arr = _datajs_array('STUDYHUB_CATEGORIES');
  return () unless $arr;
  return grep { defined } map { $_->{id} } @$arr;
}

# --------------------------------- O'qish / yozish ------------------------

sub _read_store {
  open my $fh, '<:raw', $STORE_FILE or return undef;
  local $/;
  my $text = <$fh>;
  close $fh;
  my $data = eval { JSON::PP->new->utf8(1)->decode($text) };
  return undef if $@ || ref($data) ne 'ARRAY';
  return $data;
}

sub save {
  my ($data) = @_;
  _init_dirs();
  my $json = JSON::PP->new->utf8(1)->canonical(1)->pretty(1)->encode($data);
  my $tmp  = $STORE_FILE . '.tmp';
  open my $fh, '>:raw', $tmp or die "Bazani yozib bo'lmadi: $!";
  print $fh $json;
  close $fh;
  rename $tmp, $STORE_FILE or die "Bazani almashtirib bo'lmadi: $!";
}

sub load {
  _init_dirs();
  my $data = _read_store();
  return $data if $data;
  $data = _seed_from_datajs() || [];
  save($data);
  return $data;
}

# ------------------------------- Tozalash --------------------------------

sub _clean {
  my ($value, $max) = @_;
  return undef unless defined $value;
  my $s = "$value";
  $s =~ s/<[^>]*>//g;                 # <script> kabi teg'larni olib tashlaymiz
  $s =~ s/\s+/ /g;
  $s =~ s/^\s+|\s+$//g;
  return undef if $s eq '';
  return substr($s, 0, $max);
}

sub _clean_list {
  my ($value) = @_;
  return [] unless ref($value) eq 'ARRAY';
  my @out;
  for my $item (@$value) {
    last if @out >= 8;                # ko'pi bilan 8 ta band
    my $s = _clean($item, 140);
    push @out, $s if defined $s;
  }
  return \@out;
}

# Kiruvchi ma'lumotni tekshirish. Xato bo'lsa -> xato ro'yxati qaytadi.
sub validate {
  my ($in) = @_;
  $in = {} unless ref($in) eq 'HASH';
  my (%out, %errors);

  $out{title}       = _clean($in->{title}, 200);
  $errors{title}    = 'Sarlavha kiritilmadi' unless $out{title};

  $out{description} = _clean($in->{description}, 800);
  $errors{description} = 'Qisqa tavsif kiritilmadi' unless $out{description};

  my %allowed = map { $_ => 1 } category_ids();
  $out{category}    = _clean($in->{category}, 40);
  $errors{category} = "Fan ro'yxatdan chiqdi"
    unless $out{category} && $allowed{ $out{category} };

  $out{type}        = _clean($in->{type}, 60)    || 'Hujjat';
  $out{format}      = _clean($in->{format}, 60)  || '';
  $out{details}     = _clean($in->{details}, 4000) || '';
  $out{topics}      = _clean_list($in->{topics});

  return (\%out, \%errors);
}

# --------------------------------- CRUD ----------------------------------

sub next_id {
  my ($data) = @_;
  my $max = 0;
  for my $m (@$data) {
    my $id = $m->{id} || 0;
    $max = $id if $id > $max;
  }
  return $max + 1;
}

sub _unlink_pdf {
  my ($pdf) = @_;
  return unless ref($pdf) eq 'HASH' && defined $pdf->{url};
  return unless $pdf->{url} =~ m{^/files/([a-f0-9]{32}\.pdf)$};
  my $path = "$UPLOADS_DIR/$1";
  unlink $path if -f $path;
}

sub create {
  my ($fields, $pdf) = @_;
  my $data = load();
  my $record = {
    %$fields,
    id         => next_id($data),
    sample     => JSON::PP::false,     # admin qo'shgan -> namuna emas
    created_at => _now(),
    updated_at => _now(),
  };
  $record->{pdf} = $pdf if ref($pdf) eq 'HASH';
  push @$data, $record;
  save($data);
  return $record;
}

sub update {
  my ($id, $fields, $pdf) = @_;
  my $data = load();
  for my $m (@$data) {
    next unless ($m->{id} || 0) == $id;
    for my $key (keys %$fields) { $m->{$key} = $fields->{$key}; }
    if (ref($pdf) eq 'HASH') {
      _unlink_pdf($m->{pdf});          # eski faylni o'chiramiz
      $m->{pdf} = $pdf;
    }
    $m->{updated_at} = _now();
    save($data);
    return $m;
  }
  return undef;
}

sub remove {
  my ($id) = @_;
  my $data = load();
  my @keep;
  my $removed = 0;
  for my $m (@$data) {
    if (($m->{id} || 0) == $id) {
      _unlink_pdf($m->{pdf});
      $removed = 1;
      next;
    }
    push @keep, $m;
  }
  save(\@keep) if $removed;
  return $removed;
}

# ------------------------- PDF yuklash (xavfsiz saqlash) ------------------

sub save_pdf {
  my ($original_name, $base64) = @_;
  die 'Fayl uzatilmadi' unless defined $base64 && length($base64);

  die 'Fayl formati notogri' unless $base64 =~ /^[A-Za-z0-9+\/=\r\n]+$/;
  $base64 =~ s/\s+//g;

  die 'Fayl juda katta (10 MB dan oshmasligi kerak)'
    if length($base64) > int($MAX_PDF_SIZE * 4 / 3) + 64;

  my $bytes = decode_base64($base64);
  die 'Fayl juda kichik'          if length($bytes) < 64;
  die 'Fayl juda katta (10 MB dan oshmasligi kerak)'
    if length($bytes) > $MAX_PDF_SIZE;

  # Faqat haqiqiy PDF qabul qilamiz (birinchi 5 belgi "%PDF-")
  die 'Bu PDF fayl emas' unless substr($bytes, 0, 5) eq '%PDF-';

  _init_dirs();

  # Nom tasodifiy va uning o'zidan yasaladi -> papkadan chiqib ketish
  # (path traversal) yoki takroriy nom bilan ustiga yozish mumkin emas.
  # nom 32 belgili (16 bit) bo'lishi shart: pdf_path_for va _unlink_pdf
  # aynan shu formatni kutadi.
  my $stored = substr(sha256_hex($bytes . time() . rand() . $$), 0, 32) . '.pdf';
  my $path   = "$UPLOADS_DIR/$stored";
  open my $fh, '>:raw', $path or die 'Faylni saqlab bolmadi';
  print $fh $bytes;
  close $fh;
  eval { chmod 0600, $path };

  # Ko'rsatiladigan nomni xavfsiz qilamiz
  my $name = defined $original_name ? "$original_name" : '';
  $name =~ s{.*[\\/]}{};                      # papka yo'llarini olib tashlaymiz
  $name =~ s/[^\p{L}\p{N} .()\-]/_/g;
  $name = substr($name, 0, 120);
  $name = 'material.pdf' if $name eq '';
  $name .= '.pdf' unless $name =~ /\.pdf$/i;

  return {
    url  => "/files/$stored",
    name => $name,
    size => 0 + length($bytes),
  };
}

# /files/<nom> so'rovini tekshirish va yo'lni qaytarish
sub pdf_path_for {
  my ($name) = @_;
  return unless defined $name && $name =~ /^[a-f0-9]{32}\.pdf$/;
  my $path = "$UPLOADS_DIR/$name";
  return -f $path ? $path : undef;
}

1;