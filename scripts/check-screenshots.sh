#!/bin/sh
# Markdown image references must point at a file that exists.
# A tracked png/jpg/jpeg/gif/webp used that way must live in docs/screenshots/.
# Icons and other app assets are ignored unless a markdown file references them.
set -eu

root=$(git rev-parse --show-toplevel)
cd "$root"

errors=0
refs=0

report() {
  printf '%s\n' "$1"
  errors=$((errors + 1))
}

is_raster() {
  lowered=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')
  case "$lowered" in
    *.png|*.jpg|*.jpeg|*.gif|*.webp) return 0 ;;
    *) return 1 ;;
  esac
}

# Print a repo-relative path with . and .. removed.
# Return 1 if the path escapes the repository.
normalize_rel() {
  input=$1
  result=
  rest=$input

  while :; do
    case "$rest" in
      ./*) rest=${rest#./} ;;
      *) break ;;
    esac
  done

  while [ -n "$rest" ]; do
    seg=${rest%%/*}
    case "$rest" in
      */*) rest=${rest#*/} ;;
      *) rest= ;;
    esac
    case "$seg" in
      ""|.)
        ;;
      ..)
        if [ -z "$result" ]; then
          return 1
        fi
        case "$result" in
          */*) result=${result%/*} ;;
          *) result= ;;
        esac
        ;;
      *)
        if [ -z "$result" ]; then
          result=$seg
        else
          result=$result/$seg
        fi
        ;;
    esac
  done

  printf '%s' "$result"
}

tracked_outside() {
  path=$1
  is_raster "$path" || return 1
  case "$path" in
    docs/screenshots/*) return 1 ;;
  esac
  tracked=$(git ls-files -- ":(literal)$path")
  [ "$tracked" = "$path" ]
}

check_ref() {
  md=$1
  url=$2
  case "$url" in
    /*)
      rel=$url
      while :; do
        case "$rel" in
          /*) rel=${rel#/} ;;
          *) break ;;
        esac
      done
      ;;
    *)
      dir=$(dirname "$md")
      if [ "$dir" = . ]; then
        rel=$url
      else
        rel=$dir/$url
      fi
      ;;
  esac

  if ! norm=$(normalize_rel "$rel"); then
    report "error: $md: $url does not exist"
    return
  fi
  if [ -z "$norm" ] || [ ! -f "$norm" ]; then
    report "error: $md: $url does not exist"
    return
  fi
  if tracked_outside "$norm"; then
    report "error: $md: $url is outside docs/screenshots/"
    return
  fi
  refs=$((refs + 1))
}

extract_refs() {
  awk '
    function emit(dest, endb) {
      sub(/\r$/, "", dest)
      sub(/^[[:space:]]+/, "", dest)
      sub(/[[:space:]]+$/, "", dest)
      if (dest == "") return
      if (substr(dest, 1, 1) == "<") {
        endb = index(substr(dest, 2), ">")
        if (endb == 0) return
        dest = substr(dest, 2, endb - 1)
      } else if (match(dest, /[[:space:]]/)) {
        dest = substr(dest, 1, RSTART - 1)
      }
      sub(/[?#].*$/, "", dest)
      if (dest == "") return
      if (tolower(dest) ~ /^(https?:|data:|mailto:)/) return
      if (substr(dest, 1, 2) == "//") return
      print dest
    }

    function extract_src(tag, rest, prev, val, q, end) {
      rest = tag
      while (match(rest, /[Ss][Rr][Cc][[:space:]]*=[[:space:]]*/)) {
        prev = ""
        if (RSTART > 1) prev = substr(rest, RSTART - 1, 1)
        val = substr(rest, RSTART + RLENGTH)
        rest = val
        if (prev ~ /[A-Za-z0-9_-]/) continue
        q = substr(val, 1, 1)
        if (q == "\"" || q == "'\''") {
          val = substr(val, 2)
          end = index(val, q)
          if (end == 0) return ""
          return substr(val, 1, end - 1)
        }
        end = match(val, /[[:space:]>/]/)
        if (end == 0) return val
        return substr(val, 1, end - 1)
      }
      return ""
    }

    BEGIN { fence = 0 }
    {
      line = $0
      if (line ~ /^[[:space:]]*(```|~~~)/) {
        fence = !fence
        next
      }
      if (fence) next

      rest = line
      while (match(rest, /!\[[^]]*\]\(/)) {
        rest = substr(rest, RSTART + RLENGTH)
        end = index(rest, ")")
        if (end == 0) break
        emit(substr(rest, 1, end - 1))
        rest = substr(rest, end + 1)
      }

      rest = line
      while (match(rest, /<[Ii][Mm][Gg][[:space:]>][^>]*>/)) {
        tag = substr(rest, RSTART, RLENGTH)
        rest = substr(rest, RSTART + RLENGTH)
        src = extract_src(tag)
        if (src != "") emit(src)
      }
    }
  ' "$1"
}

list=$(mktemp)
found=$(mktemp)
trap 'rm -f "$list" "$found"' EXIT

git ls-files > "$list"
while IFS= read -r md; do
  case "$md" in
    *.[Mm][Dd]) ;;
    *) continue ;;
  esac
  extract_refs "$md" > "$found"
  while IFS= read -r url; do
    [ -n "$url" ] || continue
    check_ref "$md" "$url"
  done < "$found"
done < "$list"

if [ "$errors" -gt 0 ]; then
  printf 'check-screenshots: failed (%s)\n' "$errors"
  exit 1
fi

printf 'check-screenshots: ok (%s image references)\n' "$refs"
