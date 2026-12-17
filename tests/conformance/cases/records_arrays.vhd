-- @top tb
-- @ghdl no-waves GHDL's VCD writer leaves out records and two-dimensional arrays
-- @why records, arrays of records, 2-D arrays, aggregates, functions returning composites, record signals
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  type pixel_t is record r, g, b : unsigned(7 downto 0); valid : boolean; end record;
  type line_t is array (natural range <>) of pixel_t;
  type matrix_t is array (0 to 2, 0 to 2) of integer;
  function gray(p : pixel_t) return natural is
  begin return (to_integer(p.r) * 3 + to_integer(p.g) * 6 + to_integer(p.b)) / 10; end;
  function transpose(m : matrix_t) return matrix_t is
    variable t : matrix_t;
  begin
    for i in m'range(1) loop for j in m'range(2) loop t(j, i) := m(i, j); end loop; end loop;
    return t;
  end;
  signal px : pixel_t := (r => x"00", g => x"00", b => x"00", valid => false);
  signal ln : line_t(0 to 3);
begin
  process
    constant m : matrix_t := ((1, 2, 3), (4, 5, 6), (7, 8, 9));
    variable t : matrix_t;
    variable sum : integer := 0;
  begin
    px <= (r => x"FF", g => x"80", b => x"10", valid => true);
    wait for 1 ns;
    report "gray = " & integer'image(gray(px)) & ", valid = " & boolean'image(px.valid);
    for i in ln'range loop ln(i) <= (to_unsigned(i * 60, 8), to_unsigned(255 - i * 60, 8), x"7F", i mod 2 = 0); end loop;
    wait for 1 ns;
    for i in ln'range loop sum := sum + gray(ln(i)); end loop;
    report "line gray sum = " & integer'image(sum);
    t := transpose(m);
    report "t(0,2) = " & integer'image(t(0, 2)) & ", t(2,0) = " & integer'image(t(2, 0));
    assert t(1, 0) = 2 report "transpose wrong" severity error;
    wait;
  end process;
end;
