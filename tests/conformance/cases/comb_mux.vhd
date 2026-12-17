-- @top tb
-- @why selected and conditional signal assignments, a combinational process, exhaustive self-checking testbench
library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity mux4 is
  port (a, b, c, d : in std_logic_vector(3 downto 0); sel : in std_logic_vector(1 downto 0);
        y_sel, y_cond, y_proc : out std_logic_vector(3 downto 0));
end;
architecture rtl of mux4 is
begin
  with sel select y_sel <= a when "00", b when "01", c when "10", d when others;
  y_cond <= a when sel = "00" else b when sel = "01" else c when sel = "10" else d;
  process (a, b, c, d, sel) begin
    case sel is
      when "00" => y_proc <= a;
      when "01" => y_proc <= b;
      when "10" => y_proc <= c;
      when others => y_proc <= d;
    end case;
  end process;
end;

library ieee; use ieee.std_logic_1164.all; use ieee.numeric_std.all;
entity tb is end;
architecture sim of tb is
  signal a, b, c, d, y1, y2, y3 : std_logic_vector(3 downto 0);
  signal sel : std_logic_vector(1 downto 0);
begin
  dut : entity work.mux4 port map (a, b, c, d, sel, y1, y2, y3);
  process
    type vecs is array (0 to 3) of std_logic_vector(3 downto 0);
    variable v : vecs;
  begin
    a <= x"3"; b <= x"5"; c <= x"A"; d <= x"F";
    v := (x"3", x"5", x"A", x"F");
    for i in 0 to 3 loop
      sel <= std_logic_vector(to_unsigned(i, 2));
      wait for 10 ns;
      assert y1 = v(i) and y2 = v(i) and y3 = v(i) report "mux wrong for sel " & integer'image(i) severity error;
    end loop;
    sel <= "X1";
    wait for 10 ns;
    report "sel=X1 gives " & to_string(y1) & " " & to_string(y2) & " " & to_string(y3);
    report "done";
    wait;
  end process;
end;
