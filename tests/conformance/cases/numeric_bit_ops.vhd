-- @top tb
-- @why ieee.numeric_bit on bit_vector: unsigned/signed arithmetic, shifts, rotates, resize, comparison
library ieee; use ieee.numeric_bit.all;
entity tb is end;
architecture sim of tb is
  signal u : unsigned(7 downto 0) := "00010110";
  signal s : signed(7 downto 0) := "11110110";
begin
  process begin
    wait for 1 ns;
    report "u = " & integer'image(to_integer(u)) & ", s = " & integer'image(to_integer(s));
    report "u + s = " & integer'image(to_integer(u + unsigned(s)));
    report "u * 3 = " & integer'image(to_integer(u * 3));
    report "s / 3 = " & integer'image(to_integer(s / 3)) & ", s rem 3 = " & integer'image(to_integer(s rem 3)) & ", s mod 3 = " & integer'image(to_integer(s mod 3));
    report "shift_left(u, 3) = " & integer'image(to_integer(shift_left(u, 3)));
    report "shift_right(s, 2) = " & integer'image(to_integer(shift_right(s, 2)));
    report "rotate_right(u, 1) = " & integer'image(to_integer(rotate_right(u, 1)));
    report "resize(s, 12) = " & integer'image(to_integer(resize(s, 12)));
    report "u > s: " & boolean'image(u > unsigned(s)) & ", s < 0: " & boolean'image(s < 0);
    u <= u + 1; s <= -s;
    wait for 1 ns;
    wait;
  end process;
end;
