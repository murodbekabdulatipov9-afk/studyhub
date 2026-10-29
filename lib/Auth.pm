package Auth;
# ==========================================================================
# StudyHub — ADMIN KIRISHI (server tomonida tekshiriladi)
# --------------------------------------------------------------------------
# Vazifasi:
#   1) .env faylini o'qish (maxfiy kalitlar shu yerda, kodda emas)
#   2) parolni serverda solishtirish (brauzerda emas)
#   3) imzoli sessiya cookie yaratish va tekshirish
#   4) qisqa vaqtda ko'p urinishlarni cheklash (brute force dan himoya)
#
# Muhim: bu modul HECH QACHON brauzerga yuborilmaydi. U faqat serverda ishlaydi.
# ==========================================================================

use strict;
use warnings;
use Digest::SHA qw(hmac_sha256_hex sha256_hex);
use JSON::PP;
use File::Path qw(make_path);
use Time::HiRes ();

our $COOKIE_NAME = 'sh_session';   # cookie nomi
our $TTL         = 8 * 3600;       # sessiya muddati: 8 soat
our $SESS_FILE   = 'private/sessions.json';   # faol sessiyalar (serverda)
our $MAX_FAIL    = 5;              # 5 xato urinishdan keyin ...
our $BLOCK_SECS  = 600;            # ... 10 daqiqa kiritish taqiqlanadi

my %FAIL;    # ip => [xato vaqtlari]

# --------------------------- .env faylini o'qish --------------------------

sub load_env {
  my ($file) = @_;
  open my $fh, '<:raw', $file or return 0;
  while (my $line = <$fh>) {
    chomp $line;
    $line =~ s/\r$//;
    next if $line =~ /^\s*#/ || $line =~ /^\s*$/;
    next unless $line =~ /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
    my ($key, $val) = ($1, $2);
    $val =~ s/\s+$//;
    $val =~ s/^["'](.*)["']$/$1/;
    $ENV{$key} = $val;
  }
  close $fh;
  return 1;
}

# .env da SESSION_SECRET bo'lmasa — tasodifiy yaratamiz (kodga yozilmaydi).
sub ensure_secret {
  if (!defined $ENV{SESSION_SECRET} || length($ENV{SESSION_SECRET}) < 32) {
    $ENV{SESSION_SECRET} = sha256_hex(join('.', $$, time(), rand(), $^T));
    return 0;    # sessiyalar server qayta ishlaganda bekor bo'ladi
  }
  return 1;
}

sub has_admin_config {
  return defined $ENV{ADMIN_USERNAME} && length($ENV{ADMIN_USERNAME})
      && defined $ENV{ADMIN_PASSWORD} && length($ENV{ADMIN_PASSWORD});
}

# ------------------------------ Cookie parse ------------------------------

sub parse_cookies {
  my ($header) = @_;
  my %jar;
  return \%jar unless defined $header;
  for my $pair (split /;\s*/, $header) {
    my ($k, $v) = split /=/, $pair, 2;
    next unless defined $v;
    $jar{$k} = $v;
  }
  return \%jar;
}

# ------------------------- Sessiya yaratish / tekshirish ------------------

# Sessiya tokeni tasodifiy va faqat serverda saqlanadi. Shu tufayli
# "chiqish" (logout) tokenni haqiqatan bekor qiladi: brauzerdagi nusxa
# qo'lda qaytarilsa ham, u serverdagi ro'yxatda bo'lmaydi.

sub _sess_load {
  my %h;
  if (open my $fh, '<:raw', $SESS_FILE) {
    local $/;
    my $text = <$fh>;
    close $fh;
    my $data = eval { JSON::PP->new->utf8(1)->decode($text) };
    if (ref($data) eq 'HASH') {
      for my $k (keys %$data) { $h{$k} = $data->{$k}; }
    }
  }
  return \%h;
}

sub _sess_save {
  my ($h) = @_;
  make_path('private') unless -d 'private';
  my $tmp = $SESS_FILE . '.tmp';
  open my $fh, '>:raw', $tmp or return 0;
  print $fh JSON::PP->new->utf8(1)->canonical(1)->encode($h);
  close $fh;
  return 0 unless rename $tmp, $SESS_FILE;
  eval { chmod 0600, $SESS_FILE };    # Windows'da e'tiborsiz qolishi mumkin
  return 1;
}

sub _rand_token {
  my $entropy = join('|', Time::HiRes::time(), $$, rand(), rand(), $^T);
  if (open my $fh, '<:raw', '/dev/urandom') {    # mavjud bo'lsa, undan ham
    my $buf;
    my $n = read($fh, $buf, 32);
    close $fh;
    $entropy .= $buf if defined $n && $n > 0;
  }
  return sha256_hex($entropy . ($ENV{SESSION_SECRET} // ''));
}

sub make_token {
  my $h   = _sess_load();
  my $now = time();
  for my $k (keys %$h) { delete $h->{$k} if $h->{$k} < $now; }   # eskirganlar
  my $token = _rand_token();
  $h->{$token} = int($now + $TTL);
  _sess_save($h);
  return $token;
}

sub session_cookie {
  return sprintf '%s=%s; HttpOnly; SameSite=Lax; Path=/; Max-Age=%d',
    $COOKIE_NAME, make_token(), $TTL;
}

# Cookie sarlavhasidan tokenni ajratib olish (formatni tekshirib)
sub session_token {
  my ($cookie_header) = @_;
  my $jar = parse_cookies($cookie_header);
  my $t   = $jar->{$COOKIE_NAME};
  return undef unless defined $t && $t =~ /^[0-9a-f]{64}$/;
  return $t;
}

# Chiqishda tokenni serverdagi ro'yxatdan o'chiramiz -> qayta ishlamaydi
sub revoke_session {
  my ($cookie_header) = @_;
  my $t = session_token($cookie_header);
  return 0 unless $t;
  my $h = _sess_load();
  return 0 unless exists $h->{$t};
  delete $h->{$t};
  _sess_save($h);
  return 1;
}

sub clear_cookie {
  return sprintf '%s=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0', $COOKIE_NAME;
}

# HMAC imzoni chidamli (timing-safe) solishtirish
sub _same {
  my ($a, $b) = @_;
  return 0 unless defined $a && defined $b;
  return 0 unless length($a) == length($b);
  my $diff = 0;
  for (my $i = 0; $i < length($a); $i++) {
    $diff |= ord(substr($a, $i, 1)) ^ ord(substr($b, $i, 1));
  }
  return $diff == 0;
}

sub session_valid {
  my ($cookie_header) = @_;
  my $token = session_token($cookie_header);
  return 0 unless defined $token;
  my $h   = _sess_load();
  my $exp = $h->{$token};
  return 0 unless defined $exp;                    # serverda yo'q -> bekor
  if ($exp < time()) {                             # muddati o'tgan
    delete $h->{$token};
    _sess_save($h);
    return 0;
  }
  return 1;
}

# ------------------------------- Parol tekshirish -------------------------

# Faqat SERVERDA chaqiriladi. Kalitlar .env dan olinadi, hech qayerga
# yuborilmaydi va brauzer kodi ularni hech qachon ko'rmaydi.
sub check_credentials {
  my ($user, $pass) = @_;
  return 0 unless has_admin_config();
  return 0 unless defined $user && defined $pass && length($pass);

  # Ikkala qiymatni yagona maxfiy kalit bilan imzolaymiz va solishtiramiz —
  # bu shubhasiz "timing-safe" taqqoslash beradi.
  my $given = hmac_sha256_hex($user . "\0" . $pass, $ENV{SESSION_SECRET});
  my $real  = hmac_sha256_hex(
    $ENV{ADMIN_USERNAME} . "\0" . $ENV{ADMIN_PASSWORD},
    $ENV{SESSION_SECRET}
  );
  return _same($given, $real);
}

# --------------------------- Brute force himoyasi -------------------------

sub is_blocked {
  my ($ip) = @_;
  my $now  = time();
  my @recent = grep { $now - $_ < $BLOCK_SECS } @{ $FAIL{$ip} || [] };
  $FAIL{$ip} = \@recent;
  return @recent >= $MAX_FAIL;
}

sub note_failure { push @{ $FAIL{ $_[0] } }, time(); }
sub clear_failures { delete $FAIL{ $_[0] }; }

# --------------------------- Xavfsiz javob sarlavhalari -------------------

sub security_headers {
  return join "\r\n",
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: same-origin';
}

1;