#!/usr/bin/perl
# ==========================================================================
# StudyHub — server (mahalliy ishlab chiqish)
# --------------------------------------------------------------------------
# Ishlatish:   perl server.pl          -> http://127.0.0.1:8080/index.html
# To'xtatish:  Ctrl+C
#
# Nima qiladi:
#   * Saytning ochiq (ommaviy) fayllarini ko'rsatadi: html, css, js, rasm
#   * /admin sahifasi -> admin kirish paneli
#   * /api/...       -> JSON API (faqat serverda tekshiriladi!)
#   * /files/...     -> yuklangan PDF fayllar (faqat ruxsat etilgan nomlar)
#
# XAVFSIZLIK QOIDALARI (muhim):
#   * Parol / sessiya kalitlari FAQAT serverda (.env fayli) turadi.
#     .env hech qachon brauzerga yuborilmaydi va statik fayl sifatida o'qilmaydi.
#   * Har bir POST/PUT/DELETE /api/... so'rovda sessiya cookie tekshiriladi.
#     Frontend'da "g'alati narsa yashirish" emas — haqiqiy server tekshiruvi.
#   * private/ papkasi (baza + PDFlar) hech qanday holatda ochiq emas.
#   * Brute-force: 5 xato keyin 10 daqiqa kirish taqiqlanadi.
# ==========================================================================

use strict;
use warnings;
use IO::Socket::INET;
use JSON::PP;
use lib 'lib';
use Auth;
use Store;

$| = 1;    # xabarlarni darhol yozish (jurnalda ko'rinishi uchun)

my $PORT = shift || 8080;
my $ROOT = '.';    # fayllar shu papkada; private/ alohida, ommaviy emas

# --------------------------- Maxfiy kalitlar (.env) -----------------------
# .env — GitHub'ga tushmaydi (.gitignore da). Unda admin paroli va
# sessiya kaliti turadi. Kodda hech qanday parol yo'q.
my $env_ok = Auth::load_env('.env');
Auth::ensure_secret();    # SESSION_SECRET bo'lmasa — tasodifiy yaratiladi
warn "OGOH: .env topilmadi — admin kirishini sozlab bo'lmaydi!\n" unless $env_ok;
warn "OGOH: ADMIN_USERNAME /ADMIN_PASSWORD .env da to'ldirilmagan!\n"
  unless Auth::has_admin_config();

# ------------------------------- MIME jadvali -----------------------------
my %MIME = (
  html => 'text/html; charset=utf-8',
  css  => 'text/css; charset=utf-8',
  js   => 'application/javascript; charset=utf-8',
  json => 'application/json; charset=utf-8',
  svg  => 'image/svg+xml',
  png  => 'image/png',
  jpg  => 'image/jpeg',
  webp => 'image/webp',
  gif  => 'image/gif',
  ico  => 'image/x-icon',
  txt  => 'text/plain; charset=utf-8',
  pdf  => 'application/pdf',
);

# Ochiq fayllar faqat shu kengaytmalar bilan. .env, server.pl, lib/,
# private/ — hech qachon ochilmaydi (whitelist yondashuvi).
my %OPEN_EXT = map { $_ => 1 } qw(html css js svg png jpg webp gif ico txt);

my $JSON = JSON::PP->new->utf8(1);

my $server = IO::Socket::INET->new(
  LocalAddr => '127.0.0.1',
  LocalPort => $PORT,
  Proto     => 'tcp',
  Listen    => 30,
  ReuseAddr => 1,
) or die "Portni ochib bo'lmadi $PORT: $!\n";

print "StudyHub ishga tushdi -> http://127.0.0.1:$PORT/index.html\n";
print "Admin panel         -> http://127.0.0.1:$PORT/admin\n";

# ------------------------------ Javob yozish ------------------------------

sub respond {
  my ($client, $status, $type, $body, $extra) = @_;
  $extra = '' unless defined $extra;
  print $client "HTTP/1.1 $status\r\n",
                "Content-Type: $type\r\n",
                "Content-Length: " . length($body) . "\r\n",
                "Cache-Control: no-store\r\n",
                Auth::security_headers() . "\r\n",
                $extra,
                "Connection: close\r\n\r\n",
                $body;
}

sub respond_json {
  my ($client, $status, $data, $extra) = @_;
  respond($client, $status, 'application/json; charset=utf-8',
          $JSON->encode($data), $extra);
}

# --------------------------- So'rov sarlavhalarini o'qish ------------------

sub read_headers {
  my ($client) = @_;
  my %h;
  while (my $line = <$client>) {
    last if $line =~ /^\r?\n$/;
    if ($line =~ /^([A-Za-z0-9\-]+):\s*(.*?)\r?\n$/) {
      $h{lc $1} = $2;
    }
  }
  return \%h;
}

sub read_body {
  my ($client, $len) = @_;
  return '' unless $len && $len > 0;
  return '' if $len > 20 * 1024 * 1024;    # 20 MB dan ortiq so'rov yo'q
  my $body = '';
  while (length($body) < $len) {
    my $chunk;
    my $n = read($client, $chunk, $len - length($body));
    last unless defined $n && $n > 0;
    $body .= $chunk;
  }
  return $body;
}

# ------------------------- Himoyalangan API yo'llari ----------------------

# Origin tekshiruvi (CSRF): mutation so'rovlar faqat shu saytdan kelishi kerak.
sub origin_ok {
  my ($h) = @_;
  my $origin = $h->{origin};
  return 1 unless defined $origin && $origin ne '';    # eski brauzerlar
  my $host = $h->{host} // '';
  return $origin =~ m{^https?://\Q$host\E$} ? 1 : 0;
}

sub api_session_admin {
  my ($h) = @_;
  return Auth::session_valid($h->{cookie});
}

sub handle_api {
  my ($client, $method, $full_path, $h) = @_;
  my $ip = 'local';

  # ------------------------- POST /api/login --------------------------
  if ($method eq 'POST' && $full_path eq '/api/login') {
    if (Auth::is_blocked($ip)) {
      return respond_json($client, '429 Too Many Requests',
        { error => "Juda ko'p urinish. 10 daqiqadan so'ng qayta urinib ko'ring." });
    }
    my $data = eval { $JSON->decode(read_body($client, $h->{'content-length'} || 0)) };
    if ($@ || ref($data) ne 'HASH') {
      return respond_json($client, '400 Bad Request', { error => "Noto'g'ri so'rov" });
    }
    my $ok = Auth::check_credentials($data->{username}, $data->{password});
    if (!$ok) {
      Auth::note_failure($ip);
      return respond_json($client, '401 Unauthorized',
        { error => "Login yoki parol noto'g'ri" });
    }
    Auth::clear_failures($ip);
    return respond_json($client, '200 OK', { ok => JSON::PP::true },
      'Set-Cookie: ' . Auth::session_cookie() . "\r\n");
  }

  # ------------------------ POST /api/logout --------------------------
  if ($method eq 'POST' && $full_path eq '/api/logout') {
    Auth::revoke_session($h->{cookie});    # tokeenni serverda bekor qilamiz
    return respond_json($client, '200 OK', { ok => JSON::PP::true },
      'Set-Cookie: ' . Auth::clear_cookie() . "\r\n");
  }

  # ------------------------ GET /api/session --------------------------
  if ($method eq 'GET' && $full_path eq '/api/session') {
    return respond_json($client, '200 OK',
      { admin => api_session_admin($h) ? JSON::PP::true : JSON::PP::false });
  }

  # ---------------------- GET /api/materials (ochiq) -------------------
  if ($method eq 'GET' && $full_path eq '/api/materials') {
    my $data = Store::load();
    return respond_json($client, '200 OK', { materials => $data });
  }

  # Faqat shu yerdan keyin — faqat admin (server tomonida tekshiriladi!)
  if ($method ne 'GET') {
    unless (origin_ok($h)) {
      return respond_json($client, '403 Forbidden',
        { error => "Boshqa saytdan yuborish taqiqlanadi" });
    }
    unless (api_session_admin($h)) {
      return respond_json($client, '401 Unauthorized',
        { error => "Admin sifatida kiring" });
    }
  }

  # --------------------- POST /api/materials (qo'shish) ----------------
  if ($method eq 'POST' && $full_path eq '/api/materials') {
    my $data = eval { $JSON->decode(read_body($client, $h->{'content-length'} || 0)) };
    if ($@ || ref($data) ne 'HASH') {
      return respond_json($client, '400 Bad Request', { error => "Noto'g'ri so'rov" });
    }
    my ($fields, $errors) = Store::validate($data);
    if (keys %$errors) {
      return respond_json($client, '422 Unprocessable Entity',
        { error => "Maydonlarni to'ldiring", fields => $errors });
    }

    my $pdf;
    if (defined $data->{pdf_base64} && length $data->{pdf_base64}) {
      $pdf = eval { Store::save_pdf($data->{pdf_name}, $data->{pdf_base64}) };
      if ($@) {
        my $msg = $@; $msg =~ s/\s+at \S+ line \d+.*//s;
        return respond_json($client, '422 Unprocessable Entity',
          { error => "PDF xatosi: $msg" });
      }
    }

    my $record = Store::create($fields, $pdf);
    return respond_json($client, '201 Created', { material => $record });
  }

  # ------------------ PUT /api/materials/<id> (tahrirlash) -------------
  if ($method eq 'PUT' && $full_path =~ m{^/api/materials/(\d+)$}) {
    my $id = 0 + $1;
    my $data = eval { $JSON->decode(read_body($client, $h->{'content-length'} || 0)) };
    if ($@ || ref($data) ne 'HASH') {
      return respond_json($client, '400 Bad Request', { error => "Noto'g'ri so'rov" });
    }
    my ($fields, $errors) = Store::validate($data);
    if (keys %$errors) {
      return respond_json($client, '422 Unprocessable Entity',
        { error => "Maydonlarni to'ldiring", fields => $errors });
    }

    my $pdf;
    if (defined $data->{pdf_base64} && length $data->{pdf_base64}) {
      $pdf = eval { Store::save_pdf($data->{pdf_name}, $data->{pdf_base64}) };
      if ($@) {
        my $msg = $@; $msg =~ s/\s+at \S+ line \d+.*//s;
        return respond_json($client, '422 Unprocessable Entity',
          { error => "PDF xatosi: $msg" });
      }
    }

    my $record = Store::update($id, $fields, $pdf);
    return respond_json($client, '404 Not Found', { error => "Material topilmadi" })
      unless $record;
    return respond_json($client, '200 OK', { material => $record });
  }

  # ----------------- DELETE /api/materials/<id> (o'chirish) -------------
  if ($method eq 'DELETE' && $full_path =~ m{^/api/materials/(\d+)$}) {
    my $removed = Store::remove(0 + $1);
    return respond_json($client, '404 Not Found', { error => "Material topilmadi" })
      unless $removed;
    return respond_json($client, '200 OK', { ok => JSON::PP::true });
  }

  respond_json($client, '404 Not Found', { error => "API yo'li topilmadi" });
}

# ------------------------------ PDF ochish --------------------------------

sub handle_file {
  my ($client, $name) = @_;
  my $path = Store::pdf_path_for($name);    # faqat xavfsiz nom qabul qilinadi
  unless ($path) {
    return respond($client, '404 Not Found', 'text/plain; charset=utf-8',
                   '404 Not Found');
  }
  open my $fh, '<:raw', $path or return respond($client, '404 Not Found',
    'text/plain; charset=utf-8', '404 Not Found');
  local $/;
  my $body = <$fh>;
  close $fh;

  # Yuklab olinadigan fayl nomini bazadan topamiz
  my $download = 'material.pdf';
  for my $m (@{ Store::load() }) {
    if (ref($m->{pdf}) eq 'HASH' && ($m->{pdf}{url} // '') eq "/files/$name") {
      $download = $m->{pdf}{name};
      last;
    }
  }
  respond($client, '200 OK', 'application/pdf', $body,
    'Content-Disposition: inline; filename="' . $download . "\"\r\n" .
    'Cache-Control: private, max-age=300' . "\r\n");
}

# ================================ ASOSIY AYLANMA ==========================

while (my $client = $server->accept()) {
  $client->autoflush(1);
  eval {

    my $line = <$client>;
    if (!defined $line) { close $client; return; }

    my ($method, $uri) = $line =~ /^(\S+)\s+(\S+)/;
    $method = 'GET' unless defined $method;
    $uri    = '/'    unless defined $uri;

    my $h = read_headers($client);

    my ($path, $query) = split /\?/, $uri, 2;
    $path =~ s{^/+}{};
    $path = 'index.html' if $path eq '';

    # --- API ---
    if ($path =~ /^api\//) {
      handle_api($client, $method, "/$path", $h);
      close $client;
      return;
    }

    if ($method ne 'GET' && $method ne 'HEAD') {
      respond($client, '405 Method Not Allowed', 'text/plain; charset=utf-8',
              '405 Method Not Allowed');
      close $client;
      return;
    }

    # --- PDF fayllar (faqat server ruxsati bilan) ---
    if ($path =~ m{^files/(.+)$}) {
      handle_file($client, $1);
      close $client;
      return;
    }

    # --- /admin -> admin.html ---
    $path = 'admin.html' if $path eq 'admin' || $path eq 'admin/';

    # --- Ochiq statik fayllar (whitelist) ---
    if ($path =~ /\.\./ || $path =~ m{^(private|lib)/} || $path =~ /^\./) {
      respond($client, '403 Forbidden', 'text/plain; charset=utf-8', '403 Forbidden');
      close $client;
      return;
    }

    my ($ext) = $path =~ /\.([A-Za-z0-9]+)$/;
    $ext = defined $ext ? lc $ext : '';
    unless ($OPEN_EXT{$ext}) {
      respond($client, '403 Forbidden', 'text/plain; charset=utf-8', '403 Forbidden');
      close $client;
      return;
    }

    my $file = "$ROOT/$path";
    if (-f $file && open my $fh, '<:raw', $file) {
      local $/;
      my $body = <$fh>;
      close $fh;
      respond($client, '200 OK', $MIME{$ext} || 'application/octet-stream', $body);
    } else {
      respond($client, '404 Not Found', 'text/plain; charset=utf-8', '404 Not Found');
    }
    close $client;
  };
  if ($@) {
    eval { respond($client, '500 Internal Server Error',
                   'text/plain; charset=utf-8', '500 Internal Server Error'); };
    eval { close $client; };
  }
}
